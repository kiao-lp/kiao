package playback

import (
	"context"
	"encoding/json"

	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	harnessfaults "kiao/worker/internal/hybridflow-runner/harnesses/faults"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
	"kiao/worker/internal/hybridflow-runner/turns"
	turnevents "kiao/worker/internal/hybridflow-runner/turns/events"
)

// round is what one flow node leaves the loop to do.
type round int

const (
	// The flow node was answered and marked: on to whatever it says comes after it.
	RoundOn round = iota
	// The flow node was not marked, and the reason is one that passes.
	roundAgain
	// A recurring scheduler keeps this run and forks its successors.
	roundRecurring
	roundTransfer
	// The run ends here.
	roundStop
	// The run ends here and is kept, so that saying something in its chat resumes it.
	roundSuspend
	// The flow node was a **Shutdown** and this deployment can honour it: the run ends and the machine
	// goes off with it, whatever else the board says.
	roundPowerOff
)

// playHow selects an alternative to submitting the flow node prompt. It is consumed by one attempt.
type playHow struct {
	call       *calledStart
	delegation *runstate.Delegation
	// A startup event must still be enabled when the loop rereads the root.
	kiaoReady bool
	// handoff uses a new fork of the preceding step's conversation.
	handoff bool
	// resume reopens the claim held while waiting for a usage limit to lift.
	resume bool
	// suspended reclaims an interrupted or failed AI task in its conversation.
	suspended *suspendedTurn
}

type suspendedTurn struct {
	status  string
	message *turns.TurnRequest
	refuse  func(string)
	// An HTTP resume without startTurn waits for a new turn from the client.
	awaitMessage bool
	previousTurn *turns.Turn
}

// chainStep is the loop's cursor. It carries ids and the prompt mode for one attempt.
type chainStep struct {
	flowNodeID     string
	requiredRunner string
	chat           string
	how            playHow
	// An exclusive gateway hands on its activation's output. A pointer to nil
	// represents an arrival without output. A nil pointer reads input from the board.
	input *json.RawMessage
}

func (step chainStep) nodeContext(board *pkgBoards.BoardContent, node *pkgBoards.FlowNode) pkgBoards.NodeContext {
	values := board.NodeContext(node)
	if step.input != nil {
		values.Input = *step.input
	}
	return values
}

// runExecution identifies one activation of a run. Created under ChainRunner.Mu,
// it keeps completion independent of a later Resume or Restart.
type runExecution struct {
	ctx   context.Context
	done  chan struct{}
	first chainStep
	// A branch already started by the target only needs observation.
	observe *runstate.RunnerRequest
}

// loop owns its cursor and retry budget. Shared run state goes through
// the runner's transitions; turns and board operations run outside the runner lock.
func (r *ChainRunner) loop(run *ChainRun, execution *runExecution) {
	defer close(execution.done)
	ctx, step := execution.ctx, execution.first
	if step.how.delegation != nil {
		err := r.prepareDelegation(run, &step)
		if r.stopping(run) || ctx.Err() != nil || err == context.Canceled {
			r.end(run, chainRunStopped)
			return
		}
		if err != nil {
			r.end(run, err.Error())
			return
		}
	}
	if execution.observe != nil {
		var ok bool
		step, ok = r.coordinateSegment(ctx, run, run.runnerID, *execution.observe, func() {})
		if !ok {
			return
		}
	}
	if resumed := step.how.suspended; resumed != nil && resumed.refuse != nil {
		defer func() {
			if resumed.message != nil {
				resumed.refuse("The board run could not start this message.")
			}
		}()
	}
	tries := 0

	for {
		if run.called != nil && run.called.recursive(step.flowNodeID) {
			r.say(run, runstate.NoticeError, "This chain would repeat a Call task that started it. Choose another start event.")
			r.end(run, "")
			return
		}
		if step.input != nil && !r.reserveFlowNode(ctx, run, step) {
			r.end(run, r.stoppedReason(run))
			return
		}
		outcome, fault := r.playOne(ctx, run, step)
		if outcome.Round == roundTransfer {
			next, ok := r.transfer(ctx, run, step, outcome.target)
			if !ok {
				return
			}
			step, tries = next, 0
			continue
		}
		if call := step.how.call; call != nil {
			// Capture this activation even if another run replays Start immediately.
			step.input = &outcome.output
			if run.received != nil {
				r.Mu.Lock()
				run.received.started = outcome.Round == RoundOn
				r.Mu.Unlock()
			} else {
				call.started <- outcome.Round == RoundOn
			}
		}
		step.how = playHow{}
		step.chat = outcome.Chat
		switch outcome.Round {
		case roundRecurring:
			r.runRecurring(ctx, run, outcome.schedule)
			return
		case roundStop:
			// Release the claim before publishing completion and closing done.
			r.dropFlowNode(run, step.flowNodeID)
			r.endWithResult(run, r.stoppedReason(run), outcome.branchComplete)
			return
		case roundPowerOff:
			r.powerOff(run, outcome.Title)
			return
		case roundSuspend:
			r.suspend(run, step.flowNodeID, step.chat)
			return
		case roundAgain:
			tries++
			var retry bool
			step.how, retry = r.retryRound(ctx, run, step.flowNodeID, outcome, *fault, tries)
			if !retry {
				return
			}
		case RoundOn:
			tries = 0
			r.walked(run, step.flowNodeID)
			if r.stopping(run) {
				r.end(run, chainRunStopped)
				return
			}
			next, ok := r.successor(ctx, run, step, outcome)
			if !ok {
				return
			}
			step = next
		}
	}
}

// PlayOneOutcome reports the transition and context of an attempt to the loop.
type PlayOneOutcome struct {
	Round          round
	target         string
	branchComplete bool
	schedule       *scheduleActivation
	// A nil nextID follows the current board's link. An empty selected ID ends the branch.
	nextID *string
	// output is this attempt's successful result, which another play may replace on the board.
	output json.RawMessage
	// chat is the conversation the flow node was played in — the one it had, or the one made for it,
	// which is what a flow node sent again after a failed turn goes back into.
	Chat string
	// title is the flow node as the board had it when the turn started, for the sentences said about
	// it.
	Title string
	// Harness is the execution tooling selected by the flow node's agent. It rides along
	// because a fault is read and *said* in that harness's name — and because a limit's own clock
	// is that account's, so the wait is asked of it (see refreshAt).
	Harness string
}

// playOne rereads the flow node and dispatches it by type. The outcome tells the loop its next transition.
func (r *ChainRunner) playOne(ctx context.Context, run *ChainRun, step chainStep) (PlayOneOutcome, *harnessfaults.TurnFault) {
	board, err := r.read(run.Handle)
	if err != nil {
		r.say(run, runstate.NoticeError, "The board could not be read, so the play stops here: "+err.Error())
		return PlayOneOutcome{Round: roundStop, Chat: step.chat}, nil
	}
	flowNode := board.FlowNode(step.flowNodeID)
	if flowNode == nil {
		r.say(run, runstate.NoticeError, "The flow node being played is no longer on the board; the play stops here.")
		return PlayOneOutcome{Round: roundStop, Chat: step.chat}, nil
	}
	if step.how.call != nil && (!flowNode.IsStartEvent() || (board.Board != nil && board.Board.Archived)) {
		r.say(run, runstate.NoticeError, "The selected start event changed before the call.")
		return PlayOneOutcome{Round: roundStop}, nil
	}
	if step.how.kiaoReady && !board.KiaoReadyOn(flowNode, r.cfg.CurrentRunnerID()) {
		r.say(run, runstate.NoticeWarning, "The Kiao Ready event changed before launch.")
		return PlayOneOutcome{Round: roundStop}, nil
	}
	if flowNode.ID == run.RootFlowNodeID && run.expectedProfile != "" && flowNode.ContainerProfile != run.expectedProfile {
		r.say(run, runstate.NoticeError, "The requested container profile changed before launch.")
		return PlayOneOutcome{Round: roundStop, Chat: step.chat}, nil
	}
	if resumed := step.how.suspended; resumed != nil && !flowNode.CanResumeTask(resumed.status, step.chat) {
		r.say(run, runstate.NoticeError, "The task or its conversation has changed.")
		return PlayOneOutcome{Round: roundStop, Chat: step.chat}, nil
	}
	if step.requiredRunner != "" && flowNode.Settings.Runner != step.requiredRunner {
		r.say(run, runstate.NoticeError, "The runner assignment changed during transfer. Check the card before restarting.")
		return PlayOneOutcome{Round: roundStop}, nil
	}
	mine := r.cfg.CurrentRunnerID()
	if !flowNode.Settings.MatchesRunner(mine) {
		if step.how.delegation != nil || step.how.resume || step.how.suspended != nil || step.how.handoff {
			r.say(run, runstate.NoticeError, "The runner assignment changed while preparing the task. Check its runner before restarting.")
			return PlayOneOutcome{Round: roundStop}, nil
		}
		return PlayOneOutcome{Round: roundTransfer, target: flowNode.Settings.Runner}, nil
	}
	if flowNode.IsAI() {
		if !r.cfg.AllowsPermissionMode(flowNode.Settings.Permission) {
			r.say(run, runstate.NoticeError, turnevents.BypassDisabledMessage)
			return PlayOneOutcome{Round: roundStop, Chat: step.chat}, nil
		}
		switch {
		case !flowNode.Repeatable && flowNode.Status == pkgBoards.FlowNodeStatusInterrupted && flowNode.Chat != "":
			step.chat = flowNode.Chat
			step.how.handoff = false
		case (flowNode.Repeatable || flowNode.Status == pkgBoards.FlowNodeStatusDone) &&
			!step.how.handoff && !step.how.resume && step.how.suspended == nil:
			step.chat = ""
		}
	}
	// A resume is a word said into a conversation that is already there and already holds the work it
	// picks back up. A flow node naming none is played as it stands — nothing a usage limit leaves
	// behind looks like that, but a board is edited under a run, and a chat can be cleared off a flow node
	// while its flow node is being waited on.
	if step.chat == "" {
		step.how.resume = false
	}

	if flowNode.RunsItself() {
		return r.playToItself(ctx, run, board, *flowNode, step)
	}

	return r.playAI(ctx, run, board, flowNode, step)
}
