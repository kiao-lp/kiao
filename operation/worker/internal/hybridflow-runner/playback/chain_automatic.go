package playback

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	harnessfaults "kiao/worker/internal/hybridflow-runner/harnesses/faults"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
)

// playToItself claims and dispatches automatic flow nodes. Parallel gateways check their join first.
func (r *ChainRunner) playToItself(
	ctx context.Context, run *ChainRun, board *pkgBoards.BoardContent, flowNode pkgBoards.FlowNode, step chainStep,
) (PlayOneOutcome, *harnessfaults.TurnFault) {
	out := PlayOneOutcome{Chat: step.chat, Title: flowNode.Title}
	r.Mu.Lock()
	arriving := run.afterPredecessor || len(run.trail) > 0
	r.Mu.Unlock()
	if flowNode.Type == pkgBoards.FlowNodeTypeSystemScript && arriving && scriptNeedsManualPlay(flowNode) {
		r.say(run, runstate.NoticeWarning, fmt.Sprintf("“%s” needs a manual restart from its card.", flowNode.Title))
		out.Round = roundStop
		return out, nil
	}
	if flowNode.Type == pkgBoards.FlowNodeTypeLimiter {
		return r.playLimiter(ctx, run, board, step, out), nil
	}
	if flowNode.IsParallelGateway() {
		// The parallel gateway checks for completed predecessors on a fresh board before claiming.
		return r.playParallelGateway(run, flowNode, out)
	}
	state := ChainRunStatePlaying
	switch {
	case flowNode.Type == pkgBoards.FlowNodeTypeScheduler:
		state = ChainRunStateScheduled
	case flowNode.Type == pkgBoards.FlowNodeTypeHarnessUsage:
		state = ChainRunStatePolling
	}
	r.setState(run, flowNode.ID, out.Chat, state)
	if flowNode.Type == pkgBoards.FlowNodeTypeScheduler && flowNode.Run != "" && flowNode.Run != run.Id {
		// A successor can reach an abandoned wait without going through Play.
		if _, err := r.reclaim(run.Handle, board, flowNode.ID); err != nil {
			r.say(run, runstate.NoticeError, "Could not recover the previous Scheduler claim: "+err.Error())
			out.Round = roundStop
			return out, nil
		}
	}
	claimed, err := r.claimFlowNode(ctx, run, step.input != nil, func() (*pkgBoards.BoardContent, error) {
		return r.startNode(run, flowNode, arriving)
	})
	if err != nil {
		if !r.stopping(run) && ctx.Err() == nil {
			r.say(run, runstate.NoticeError, "The board could not be written, so the play stops here: "+err.Error())
		}
		out.Round = roundStop
		return out, nil
	}

	node := claimed.FlowNode(flowNode.ID)
	if node == nil {
		out.Round = roundStop
		return out, nil
	}
	if node.Settings.Runner != flowNode.Settings.Runner || !node.Settings.MatchesRunner(r.cfg.CurrentRunnerID()) {
		r.say(run, runstate.NoticeError, "The runner assignment changed during the claim.")
		r.fail(run, node.ID)
		out.Round = roundStop
		return out, nil
	}
	if node.Type != flowNode.Type {
		r.say(run, runstate.NoticeError, "The flow node type changed while it was being claimed.")
		r.fail(run, node.ID)
		out.Round = roundStop
		return out, nil
	}
	if flowNode.ContainerProfile != "" && node.ContainerProfile != flowNode.ContainerProfile {
		r.say(run, runstate.NoticeError, "The script claim has a different container profile.")
		out.Round = roundStop
		r.fail(run, node.ID)
		return out, nil
	}
	switch node.Type {
	case pkgBoards.FlowNodeTypeCall:
		return r.playCall(ctx, run, *node, step.nodeContext(claimed, node).Input, out), nil
	case pkgBoards.FlowNodeTypeKiaoReady, pkgBoards.FlowNodeTypeStart:
		if node.Type == pkgBoards.FlowNodeTypeKiaoReady && !claimed.KiaoReadyOn(node, r.cfg.CurrentRunnerID()) {
			r.say(run, runstate.NoticeWarning, "Kiao Ready changed before launch.")
			out.Round = roundStop
			return out, nil
		}
		if step.how.call != nil {
			out.output = step.how.call.value
		}
		return r.playStart(ctx, run, node.ID, claimed.NodeContext(node), out), nil
	case pkgBoards.FlowNodeTypeEnd:
		return r.playEnd(ctx, run, *node, claimed.NodeContext(node), out), nil
	case pkgBoards.FlowNodeTypeShutdown:
		return r.playShutdown(run, *node, out)
	case pkgBoards.FlowNodeTypeScheduler:
		return r.playSchedule(ctx, run, *node, step.nodeContext(claimed, node), out)
	case pkgBoards.FlowNodeTypeHarnessUsage:
		return r.playHarnessUsage(ctx, run, *node, step.nodeContext(claimed, node), out), nil
	case pkgBoards.FlowNodeTypeExclusiveGateway:
		return r.playExclusiveGateway(ctx, run, *node, step.nodeContext(claimed, node), out), nil
	case pkgBoards.FlowNodeTypeSystemScript:
		return r.playSystemScript(ctx, run, claimed, *node, step, out), nil
	default:
		r.say(run, runstate.NoticeError, "The flow node type cannot be played automatically.")
		r.fail(run, node.ID)
		out.Round = roundStop
		return out, nil
	}
}

func (r *ChainRunner) playStart(ctx context.Context, run *ChainRun, id string, values pkgBoards.NodeContext, out PlayOneOutcome) PlayOneOutcome {
	err := values.PrepareFolders(func(folder string, files []string, workflowID string) error {
		if workflowID != "" {
			return r.groupFolders.PrepareOwnedFolder(ctx, folder, files, workflowID)
		}
		return r.groupFolders.PrepareFolder(ctx, folder, files)
	})
	if r.stopping(run) || ctx.Err() != nil {
		out.Round = roundStop
		return out
	}
	if err != nil {
		r.say(run, runstate.NoticeError, fmt.Sprintf("“%s” could not prepare the group folder: %s", out.Title, err))
		r.fail(run, id)
		out.Round = roundStop
		return out
	}
	return r.completeAutomatic(run, id, out.output, out)
}

func (r *ChainRunner) playEnd(ctx context.Context, run *ChainRun, node pkgBoards.FlowNode, values pkgBoards.NodeContext, out PlayOneOutcome) PlayOneOutcome {
	out.Round = roundStop
	if r.stopping(run) || ctx.Err() != nil {
		return out
	}
	if node.DeleteWorkflowFolder {
		folder, err := values.WorkflowFolder()
		if err == nil && folder != "" {
			err = r.groupFolders.DeleteOwnedFolder(ctx, folder, values.Workflow.ID)
		}
		if r.stopping(run) || ctx.Err() != nil {
			return out
		}
		if err != nil {
			r.say(run, runstate.NoticeError, "Could not delete the workflow folder: "+err.Error())
			r.fail(run, node.ID)
			return out
		}
	}
	out.nextID = new("")
	return r.completeAutomatic(run, node.ID, nil, out)
}

func (r *ChainRunner) playLimiter(ctx context.Context, run *ChainRun, board *pkgBoards.BoardContent, step chainStep, out PlayOneOutcome) PlayOneOutcome {
	out.Round = roundStop
	if r.stopping(run) || ctx.Err() != nil {
		return out
	}
	r.setState(run, step.flowNodeID, out.Chat, ChainRunStatePlaying)
	if _, err := r.claimFlowNode(ctx, run, step.input != nil, func() (*pkgBoards.BoardContent, error) {
		if board == nil {
			var err error
			board, err = r.read(run.Handle)
			if err != nil {
				return nil, err
			}
		}
		node := board.FlowNode(step.flowNodeID)
		if node == nil {
			return nil, fmt.Errorf("the limiter is no longer on the board")
		}
		input := step.nodeContext(board, node).Input
		completed, next, err := r.Boards.PassLimiter(ctx, run.Handle, node.ID, run.Id, node.Revision, input)
		if err != nil {
			board = nil
			return nil, err
		}
		*node = *completed
		out.nextID = &next
		out.output = input
		return board, nil
	}); err != nil {
		if !r.stopping(run) && ctx.Err() == nil {
			r.say(run, runstate.NoticeError, fmt.Sprintf("“%s” could not select a branch: %s", out.Title, err))
		}
		return out
	}
	out.Round = RoundOn
	return out
}

// playShutdown marks completion before powering off. Unsupported deployments mark an error.
func (r *ChainRunner) playShutdown(
	run *ChainRun, flowNode pkgBoards.FlowNode, out PlayOneOutcome,
) (PlayOneOutcome, *harnessfaults.TurnFault) {
	if r.Shutdown == nil {
		r.say(run, runstate.NoticeWarning, fmt.Sprintf("“%s” asks for the machine to be shut down, and this"+
			" deployment cannot; the play stops here.", flowNode.Title))
		r.fail(run, flowNode.ID)
		out.Round = roundStop
		return out, nil
	}
	// Marked before the command goes out, and it is the last thing written: this process does not
	// live to see the machine go down, so a mark left for afterwards is a mark never made.
	if err := r.mark(run, func() (*pkgBoards.BoardContent, error) {
		return r.Boards.Finish(run.Handle, flowNode.ID, run.Id, pkgBoards.PlayResult{Status: pkgBoards.FlowNodeStatusDone})
	}); err != nil {
		r.say(run, runstate.NoticeError, "The board could not be written, so the play stops here: "+err.Error())
		out.Round = roundStop
		return out, nil
	}
	out.Round = roundPowerOff
	return out, nil
}

func (r *ChainRunner) playSchedule(
	ctx context.Context, run *ChainRun, flowNode pkgBoards.FlowNode, values pkgBoards.NodeContext, out PlayOneOutcome,
) (PlayOneOutcome, *harnessfaults.TurnFault) {
	out.Round = roundStop
	if _, recurring := pkgBoards.ParseRecurrence(flowNode.At); recurring {
		out.schedule = r.activation(run, flowNode, values.Input)
		if r.schedules != nil {
			if err := r.schedules.Save(*out.schedule); err != nil {
				r.say(run, runstate.NoticeError, "Could not save the recurring schedule. Check the worker state directory. "+err.Error())
				r.fail(run, flowNode.ID)
				return out, nil
			}
		}
		out.Round = roundRecurring
		return out, nil
	}
	when, err := flowNode.ScheduledAt(values)
	if err != nil {
		r.say(run, runstate.NoticeError, fmt.Sprintf("“%s” could not start its wait: %s", flowNode.Title, err))
		r.fail(run, flowNode.ID)
		return out, nil
	}
	if when.After(time.Now()) {
		r.say(run, runstate.NoticeInfo, fmt.Sprintf("“%s” is waiting until %s.", flowNode.Title, when.Format("2 Jan 15:04")))
		if !r.waitUntil(ctx, run, flowNode.ID, out.Chat, ChainRunStateScheduled, when, "") {
			return out, nil
		}
	} else {
		r.LogNote(run, flowNode.ID, out.Chat, "", "the scheduled moment is past; carrying on")
	}
	out = r.completeAutomatic(run, flowNode.ID, values.Input, out)
	if out.Round == RoundOn {
		r.LogNote(run, flowNode.ID, out.Chat, runstate.NoticeInfo, "Scheduler wait completed.")
	}
	return out, nil
}

func (r *ChainRunner) playHarnessUsage(
	ctx context.Context, run *ChainRun, flowNode pkgBoards.FlowNode, values pkgBoards.NodeContext, out PlayOneOutcome,
) PlayOneOutcome {
	out.Round = roundStop
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	wake := run.waking()
	go func() {
		select {
		case <-wake:
			cancel()
		case <-ctx.Done():
		}
	}()

	err := r.waitForHarnessUsage(ctx, run, flowNode, out.Chat)
	if ctx.Err() != nil || r.stopping(run) {
		return out
	}
	if err != nil {
		r.say(run, runstate.NoticeError, err.Error())
		r.fail(run, flowNode.ID)
		return out
	}
	return r.completeAutomatic(run, flowNode.ID, values.Input, out)
}

func (r *ChainRunner) completeAutomatic(run *ChainRun, id string, input json.RawMessage, out PlayOneOutcome) PlayOneOutcome {
	if err := r.mark(run, func() (*pkgBoards.BoardContent, error) {
		return r.Boards.Finish(run.Handle, id, run.Id, pkgBoards.PlayResult{Status: pkgBoards.FlowNodeStatusDone, Output: input})
	}); err != nil {
		r.say(run, runstate.NoticeError, "The board could not be written, so the play stops here: "+err.Error())
		out.Round = roundStop
		return out
	}
	out.Round = RoundOn
	out.output = input
	return out
}

// powerOff ends the run, allows notification delivery, then invokes the shutdown port.
func (r *ChainRunner) powerOff(run *ChainRun, title string) {
	pkgBoards.LogChainRun.Info("the played flow node is a shutdown", "run", run.Id, "flowNode", title)
	r.say(run, runstate.NoticeInfo, fmt.Sprintf("“%s” shuts the machine down; the play ends here.", title))
	r.endWithResult(run, "", true)
	time.Sleep(r.ShutdownGrace)
	if err := r.Shutdown(); err != nil {
		// The run is over either way — the board ends on this flow node — so this is only ever news, and
		// it is news worth having: a machine that stayed on because polkit refused says so rather
		// than being found on in the morning with nothing to explain it.
		pkgBoards.LogChainRun.Error("the machine could not be shut down", "run", run.Id, "error", err)
		r.say(run, runstate.NoticeError, "The machine could not be shut down: "+err.Error())
	}
}
