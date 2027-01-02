package playback

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/playback/state"
)

// RunnerRelay carries only playback operations between workers sharing a store.
type RunnerRelay interface {
	Exchange(context.Context, string, state.RunnerRequest) (state.RunnerReply, error)
	Receive(context.Context, string) (state.RunnerMessage, error)
	Reply(context.Context, string, string, state.RunnerReply) error
}

type receivedRun struct {
	parentID         string
	next             *state.Arrival
	started, success bool
	call             *calledChain
}

// ReceiveDelegations runs for the lifetime of the worker, including after a
// change to runner.json. A command taken for a previous identity is refused.
func (r *ChainRunner) ReceiveDelegations(ctx context.Context) {
	for ctx.Err() == nil {
		target := r.cfg.CurrentRunnerID()
		if target != "" {
			started := time.Now()
			msg, err := r.Relay.Receive(ctx, target)
			// Renew an idle long poll immediately. Back off if a misconfigured
			// endpoint keeps returning an empty response without waiting.
			if err == nil && msg.Ticket == "" && time.Since(started) > time.Second {
				continue
			}
			if err == nil && msg.Ticket != "" {
				go func() {
					reply := r.answerRunner(target, msg.Body)
					if err := r.Relay.Reply(ctx, target, msg.Ticket, reply); err != nil && ctx.Err() == nil {
						boards.LogChainRun.Warn("could not deliver runner reply", "run", msg.Body.ID, "error", err)
					}
				}()
				continue
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(2 * time.Second):
		}
	}
}

func arrivalInput(a state.Arrival) *json.RawMessage {
	if !a.Captured {
		return nil
	}
	return &a.Input
}

// Older receivers can return this v1 response between accepting Start and
// registering the run. Only an unacknowledged launch can be in that window.
const unconfirmedDelegation = "The target cannot confirm this delegated run. Check the target worker before restarting."

// Register the ID before any network or agent lookup. The relay acknowledges
// receipt, while the normal run registry owns the outcome of preparation.
func (r *ChainRunner) acceptDelegation(target string, d *state.Delegation) error {
	if d == nil || d.Runner != target || d.Step.Runner != target || !chainRunIDRe.MatchString(d.ID) ||
		strings.TrimSpace(d.Board) == "" || strings.TrimSpace(d.Step.Node) == "" {
		return errors.New("Invalid delegated run or runner identity.")
	}
	if r.Runners == nil {
		return errors.New("The runner registry is unavailable.")
	}
	how := playHow{delegation: d}
	if d.Called {
		how.call = &calledStart{value: d.Value}
	}
	run := &ChainRun{
		Id:               d.ID,
		Name:             d.Name,
		Handle:           d.Board,
		Owner:            access.Identity{User: d.Owner, Source: "RUNNER"},
		RootFlowNodeID:   d.Step.Node,
		FlowNodeID:       d.Step.Node,
		afterPredecessor: d.AfterPredecessor,
		input:            arrivalInput(d.Step),
		trail:            d.Trail,
		received:         &receivedRun{},
		State:            ChainRunStatePlaying,
		startedAt:        time.Now(),
	}
	if len(d.Callers) != 0 {
		run.called = &calledChain{callers: d.Callers, pending: 1, done: make(chan struct{})}
		run.received.call = run.called
	}
	r.Mu.Lock()
	if r.closing || r.cfg.CurrentRunnerID() != target {
		r.Mu.Unlock()
		return errors.New("The target worker is no longer available.")
	}
	if r.find(d.ID) != nil || r.runLogs.hasRun(d.ID) {
		r.Mu.Unlock()
		return errors.New("The delegated run already exists.")
	}
	if held := r.holder(d.Board, d.Step.Node); held != nil {
		if run.input == nil {
			r.Mu.Unlock()
			return fmt.Errorf("“%s” is already playing this flow node", held.Name)
		}
		run.State = ChainRunStateQueued
	}
	execution := r.startLocked(run, nil, how)
	execution.first.requiredRunner = target
	dto := snapshotOf(run)
	r.Mu.Unlock()
	r.launch(run, execution, dto)
	return nil
}

// Preparation performs the same target checks as direct Play, before any
// claim. A failed lookup or refusal is retained under the acknowledged ID.
func (r *ChainRunner) prepareDelegation(run *ChainRun, step *chainStep) error {
	d := step.how.delegation
	if _, err := r.Runners.Runner(d.Runner); err != nil {
		return err
	}
	if r.stopping(run) {
		return context.Canceled
	}
	board, err := r.read(run.Handle)
	if err != nil {
		return err
	}
	if r.stopping(run) {
		return context.Canceled
	}
	if board.Board != nil && board.Board.ID != "" && board.Board.ID != run.Handle {
		return errors.New("The delegated board changed before launch.")
	}
	node := board.FlowNode(step.flowNodeID)
	if node == nil {
		return errors.New("The assigned card is no longer on the board.")
	}
	if err := r.checkLaunch(board, node, step.how, d.Profile, d.AfterPredecessor); err != nil {
		return err
	}
	r.Mu.Lock()
	defer r.Mu.Unlock()
	if r.closing || run.stopping || run.gone {
		return context.Canceled
	}
	if board.Board != nil && board.Board.ID != "" {
		run.boardAddress = run.Handle
	}
	step.chat = node.ChatForPlay()
	run.Chat, run.expectedProfile = step.chat, node.ContainerProfile
	run.chain = boards.ChainFrom(board, run.trail, node.ID)
	markChain(run)
	return nil
}

func (r *ChainRunner) answerRunner(target string, req state.RunnerRequest) state.RunnerReply {
	if r.cfg.CurrentRunnerID() != target || target == "" {
		return state.RunnerReply{Error: "The target worker changed its runner identity."}
	}
	if req.Action == "start" {
		if req.Start == nil || req.Start.ID != req.ID {
			return state.RunnerReply{Error: "Missing delegation details."}
		}
		if err := r.acceptDelegation(target, req.Start); err != nil {
			return state.RunnerReply{Error: err.Error()}
		}
	}
	r.Mu.Lock()
	run := r.find(req.ID)
	if run == nil || run.received == nil || run.runnerID != target {
		r.Mu.Unlock()
		return state.RunnerReply{Error: unconfirmedDelegation}
	}
	owner := run.Owner
	r.Mu.Unlock()
	switch req.Action {
	case "start", "inspect":
	case "stop":
		if err := r.Stop(req.ID); err != nil {
			return state.RunnerReply{Error: err.Error()}
		}
	case "resume":
		if _, err := r.ResumeNow(owner, req.ID); err != nil {
			return state.RunnerReply{Error: err.Error()}
		}
	default:
		return state.RunnerReply{Error: "Unsupported runner operation."}
	}

	r.Mu.Lock()
	received := run.received
	result := state.RunnerReply{Run: snapshotOf(run), Started: received.started, Success: received.success, Next: received.next, Trail: slices.Clone(run.trail)}
	// List only retained branches. A long-lived Scheduler never accumulates
	// an unbounded list of occurrences.
	for _, child := range r.Runs {
		if child.received != nil && child.received.parentID == run.Id {
			result.Branches = append(result.Branches, state.DelegatedBranch{ID: child.Id, Name: child.Name, Root: child.RootFlowNodeID, StartedAt: child.startedAt.UnixMilli()})
		}
	}
	if call := received.call; call != nil && result.Run.State == ChainRunStateEnded {
		if call.pending > 0 {
			result.Run.State, result.Run.EndedAt = ChainRunStatePlaying, 0
		} else {
			result.Success = !call.failed
		}
	}
	r.Mu.Unlock()
	logs, err := r.SystemScriptLogs(req.ID)
	if err == nil && req.LogOffset >= 0 && req.LogOffset < len(logs) {
		result.Logs = logs[req.LogOffset:]
	}
	return result
}
