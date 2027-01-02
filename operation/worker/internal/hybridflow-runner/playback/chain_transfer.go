package playback

import (
	"context"
	"fmt"
	"slices"
	"time"

	idgen "kiao/worker/internal/core/ids"
	"kiao/worker/internal/hybridflow-runner/playback/state"
)

func arrival(step chainStep, target string) state.Arrival {
	a := state.Arrival{Node: step.flowNodeID, Runner: target, Captured: step.input != nil}
	if step.input != nil {
		a.Input = *step.input
	}
	return a
}

// The launching worker owns the public run ID. Each remote segment executes
// through the normal loop until a different assignment returns the cursor here.
// This keeps the number of waiting workers constant even for a loop A→B→A.
func (r *ChainRunner) transfer(ctx context.Context, run *ChainRun, step chainStep, target string) (chainStep, bool) {
	a := arrival(step, target)
	if run.received != nil {
		r.Mu.Lock()
		run.received.next = &a
		r.Mu.Unlock()
		r.endWithResult(run, "Continuing on runner "+target+".", true)
		return chainStep{}, false
	}

	call := step.how.call
	defer func() {
		if call != nil {
			call.started <- false
		}
	}()
	if r.stopping(run) || ctx.Err() != nil {
		r.end(run, chainRunStopped)
		return chainStep{}, false
	}
	d := &state.Delegation{ID: "run-" + idgen.NowMillisStr() + "-" + idgen.RandID(), Board: run.Handle, Name: run.Name, Owner: run.Owner.User, Step: a, Runner: target}
	r.Mu.Lock()
	d.Trail = slices.Clone(run.trail)
	d.AfterPredecessor = run.afterPredecessor || len(run.trail) > 0
	if step.flowNodeID == run.RootFlowNodeID {
		d.Profile = run.expectedProfile
	}
	if call != nil {
		d.Called, d.Value = true, call.value
	}
	if run.called != nil {
		d.Callers = slices.Clone(run.called.callers)
	}
	run.runnerID, run.remoteRunID = target, d.ID
	r.Mu.Unlock()
	r.setState(run, step.flowNodeID, "", ChainRunStatePlaying)
	r.LogNote(run, step.flowNodeID, "", state.NoticeInfo, "Delegating to runner "+target+" ("+d.ID+").")

	req := state.RunnerRequest{Action: "start", ID: d.ID, Start: d}
	return r.coordinateSegment(ctx, run, target, req, func() {
		if call != nil {
			call.started <- true
			call = nil
		}
	})
}

func (r *ChainRunner) coordinateSegment(ctx context.Context, run *ChainRun, target string, req state.RunnerRequest, started func()) (chainStep, bool) {
	reply, err := r.followDelegation(ctx, run, target, req, started)
	if err != nil {
		r.say(run, state.NoticeError, fmt.Sprintf("Runner %s, run %s. %s", r.runnerName(target), req.ID, err))
		r.end(run, "")
		return chainStep{}, false
	}
	if r.stopping(run) || ctx.Err() != nil {
		r.end(run, chainRunStopped)
		return chainStep{}, false
	}
	if reply.Next == nil || !reply.Success {
		if !reply.Success {
			r.say(run, state.NoticeError, "Runner "+r.runnerName(target)+". "+reply.Run.Ending)
		}
		r.endWithResult(run, "", reply.Success)
		return chainStep{}, false
	}
	next := reply.Next
	r.Mu.Lock()
	run.runnerID, run.remoteRunID, run.ending = next.Runner, "", ""
	r.Mu.Unlock()
	return chainStep{flowNodeID: next.Node, requiredRunner: next.Runner, input: arrivalInput(*next)}, true
}

const delegationRecoveryWindow = 20 * time.Second

func (r *ChainRunner) followDelegation(ctx context.Context, run *ChainRun, target string, req state.RunnerRequest, started func()) (state.RunnerReply, error) {
	if r.Relay == nil {
		return state.RunnerReply{}, fmt.Errorf("This worker does not support delegation.")
	}
	pending := req.Start
	var outage time.Time
	var knownBranches map[string]bool
	wake := run.waking()
	for {
		reply, err := r.Relay.Exchange(ctx, target, req)
		// Never resend Start, even when its acknowledgement is lost.
		req.Action, req.Start = "inspect", nil
		delay := 500 * time.Millisecond
		switch {
		case ctx.Err() != nil:
			return reply, ctx.Err()
		case err != nil:
			if outage.IsZero() {
				outage = time.Now()
				message := "Checking run " + req.ID + " on runner " + target + ". " + err.Error()
				if pending != nil {
					r.LogNote(run, pending.Step.Node, "", state.NoticeInfo, message)
				} else {
					r.say(run, state.NoticeWarning, message)
				}
			}
			if time.Since(outage) >= delegationRecoveryWindow {
				return reply, fmt.Errorf("Contact was lost. Check the target before restarting. %w", err)
			}
			delay = time.Second
		case pending != nil && !outage.IsZero() && reply.Error == unconfirmedDelegation && time.Since(outage) < delegationRecoveryWindow:
			// An older target can still be preparing the agent after the
			// relay timeout. Keep the original deadline for confirmation.
			delay = time.Second
		case reply.Error != "":
			return reply, fmt.Errorf("%s", reply.Error)
		case reply.Run == nil || reply.Run.ID != req.ID || reply.Run.RunnerID != target:
			return reply, fmt.Errorf("The target returned an incompatible run. Check its version and identity.")
		default:
			pending = nil
			outage = time.Time{}
			if reply.Started {
				started()
			}
			for _, log := range reply.Logs {
				// A terminal belongs to the remote worker; its masked log is portable.
				log.TerminalID = ""
				r.runLogs.script(run.Id, log)
			}
			req.LogOffset += len(reply.Logs)
			r.observeSegment(run, reply)
			if len(reply.Branches) > 0 || len(knownBranches) > 0 {
				current := make(map[string]bool, len(reply.Branches))
				for _, branch := range reply.Branches {
					if !knownBranches[branch.ID] {
						r.observeBranch(run, target, branch)
					}
					current[branch.ID] = true
				}
				knownBranches = current
			}
			if reply.Run.State == ChainRunStateEnded {
				return reply, nil
			}
			if reply.Run.State == ChainRunStateScheduled || reply.Run.State == ChainRunStateSuspended {
				delay = 2 * time.Second
			}
		}
		select {
		case <-ctx.Done():
			return reply, ctx.Err()
		case <-wake:
			wake = nil
		case <-time.After(delay):
		}
		if r.stopping(run) {
			req.Action = "stop"
		}
	}
}

// Give a branch the same independent controls and lifetime as a local fork.
// It can return to this worker with its captured input, just like its parent.
func (r *ChainRunner) observeBranch(parent *ChainRun, target string, branch state.DelegatedBranch) {
	r.Mu.Lock()
	if r.closing || parent.gone || !chainRunIDRe.MatchString(branch.ID) {
		r.Mu.Unlock()
		return
	}
	run := &ChainRun{
		Id: "run-" + idgen.NowMillisStr() + "-" + idgen.RandID()[:4], Name: branch.Name,
		Handle: parent.Handle, boardAddress: parent.boardAddress, Owner: parent.Owner,
		RootFlowNodeID: branch.Root, FlowNodeID: branch.Root, State: ChainRunStatePlaying,
		startedAt: runTime(branch.StartedAt), called: parent.called,
	}
	if run.called != nil {
		run.called.pending++
	}
	execution := r.startLocked(run, nil, playHow{})
	run.runnerID, run.remoteRunID = target, branch.ID
	execution.observe = &state.RunnerRequest{ID: branch.ID, Action: "inspect"}
	r.Mu.Unlock()
	r.runLogs.Create(run.Id, run.Name, run.Handle, branch.Root, run.Owner.User, run.startedAt)
	r.announce(nil)
	go r.loop(run, execution)
}

func (r *ChainRunner) resumeDelegation(run *state.HarnessChainRunDto) (*state.HarnessChainRunDto, error) {
	reply, err := r.Relay.Exchange(context.Background(), run.RunnerID, state.RunnerRequest{ID: run.RemoteRunID, Action: "resume"})
	if err != nil {
		return nil, err
	}
	if reply.Error != "" {
		return nil, fmt.Errorf("%s", reply.Error)
	}
	if reply.Run == nil || reply.Run.ID != run.RemoteRunID || reply.Run.RunnerID != run.RunnerID {
		return nil, fmt.Errorf("The target could not confirm the resumed run.")
	}
	// The observer owns changes to the local run, including its log offset.
	run.State = reply.Run.State
	return run, nil
}

func (r *ChainRunner) observeSegment(run *ChainRun, reply state.RunnerReply) {
	d := reply.Run
	r.Mu.Lock()
	// Until the target has read the board, keep the origin's forecast.
	chain := d.FlowNodes
	if len(chain) == 0 && d.FlowNodeID == run.FlowNodeID {
		chain = run.chain
	}
	moved := run.FlowNodeID != d.FlowNodeID
	if moved {
		r.flowNodeReleasedLocked()
	}
	changed := moved || run.State != d.State || run.ending != d.Ending || run.Chat != d.Chat || len(reply.Logs) > 0 ||
		!slices.Equal(run.chain, chain) || !run.retryAt.Equal(runTime(d.RetryAt)) || !run.documentAt.Equal(runTime(d.DocumentAt))
	run.FlowNodeID, run.Chat, run.ending = d.FlowNodeID, d.Chat, d.Ending
	run.chain, run.trail = chain, reply.Trail
	run.retryAt, run.documentAt = runTime(d.RetryAt), runTime(d.DocumentAt)
	if !run.stopping && d.State != ChainRunStateEnded {
		run.State = d.State
	}
	r.Mu.Unlock()
	if changed {
		r.LogState(run, d.FlowNodeID, d.Chat, d.State)
		r.announce(nil)
	}
}

func runTime(millis int64) time.Time {
	if millis == 0 {
		return time.Time{}
	}
	return time.UnixMilli(millis)
}
