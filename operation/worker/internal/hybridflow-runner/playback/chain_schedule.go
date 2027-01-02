package playback

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"time"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/core/http"
	"kiao/worker/internal/hybridflow-runner/boards"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
)

// Only the activation is local. The board owns the rule, claim and current successor.
type scheduleActivation struct {
	ID, Name, Handle, Address, Root, Node, At string
	Owner                                     access.Identity
	StartedAt                                 time.Time
	Trail                                     []string
	Input                                     json.RawMessage
	Delegated                                 bool `json:",omitempty"`
}

func (r *ChainRunner) activation(run *ChainRun, node boards.FlowNode, input json.RawMessage) *scheduleActivation {
	r.Mu.Lock()
	defer r.Mu.Unlock()
	run.recurring = true
	if r.closing {
		run.cancel()
	}
	return &scheduleActivation{
		ID: run.Id, Name: run.Name, Handle: run.Handle, Address: run.boardAddress,
		Root: run.RootFlowNodeID, Node: node.ID, At: node.At,
		Owner: run.Owner, StartedAt: run.startedAt, Trail: slices.Clone(run.trail), Input: input,
		Delegated: run.received != nil,
	}
}

// RecoverSchedules restores waits on this worker only. A restart never plays the
// original chain or catches up missed occurrences. Firing still requires the live claim.
func (r *ChainRunner) RecoverSchedules() {
	if r.schedules == nil || r.Boards == nil {
		return
	}
	saved, err := r.schedules.List()
	if err != nil {
		boards.LogChainRun.Error("cannot load recurring schedules", "error", err)
		return
	}
	for _, a := range saved {
		if _, ok := boards.ParseRecurrence(a.At); !ok {
			boards.LogChainRun.Warn("invalid recurring schedule", "run", a.ID)
			continue
		}
		r.Mu.Lock()
		if r.closing || r.find(a.ID) != nil || r.holder(a.Handle, a.Node) != nil {
			r.Mu.Unlock()
			continue
		}
		run := &ChainRun{
			Id: a.ID, Name: a.Name, Handle: a.Handle, boardAddress: a.Address, RootFlowNodeID: a.Root,
			FlowNodeID: a.Node, Owner: a.Owner, startedAt: a.StartedAt, trail: a.Trail,
			State: ChainRunStateScheduled, recurring: true,
		}
		if a.Delegated {
			run.received = &receivedRun{}
		}
		execution := r.startLocked(run, nil, playHow{})
		r.Mu.Unlock()
		go func() {
			defer close(execution.done)
			if !r.restoreSchedule(run, &a) {
				r.say(run, runstate.NoticeWarning, "The saved Scheduler or its claim has changed. Check the board before pressing Play again.")
				r.finishSchedule(run, &a)
				return
			}
			r.runRecurring(execution.ctx, run, &a)
		}()
	}
}

func (a *scheduleActivation) matches(node *boards.FlowNode) bool {
	return node != nil && node.Run == a.ID && node.Type == boards.FlowNodeTypeScheduler && node.At == a.At &&
		(node.Status == boards.FlowNodeStatusRunning || node.Completed())
}

// Restore the visible chain when the store is reachable. A temporary outage
// leaves the wait intact. Every firing still checks the claim atomically.
func (r *ChainRunner) restoreSchedule(run *ChainRun, a *scheduleActivation) bool {
	board, err := r.read(a.Handle)
	if err != nil {
		var refusal *httpkit.HTTPError
		return !errors.As(err, &refusal) || refusal.Status != http.StatusNotFound
	}
	if node := board.FlowNode(a.Node); !a.matches(node) || !node.Settings.MatchesRunner(r.cfg.CurrentRunnerID()) {
		return false
	}
	r.Mu.Lock()
	run.chain = boards.ChainFrom(board, run.trail, a.Node)
	markChain(run)
	r.Mu.Unlock()
	return true
}

func (r *ChainRunner) runRecurring(ctx context.Context, run *ChainRun, a *scheduleActivation) {
	rule, _ := boards.ParseRecurrence(a.At)
	for !r.stopping(run) && ctx.Err() == nil {
		when := rule.Next(time.Now())
		if !r.waitUntil(ctx, run, a.Node, "", ChainRunStateScheduled, when, a.At) {
			break
		}
		if !r.fireSchedule(ctx, run, a) {
			break
		}
	}
	r.Mu.Lock()
	shutdown := r.closing && !run.stopping && !run.gone
	r.Mu.Unlock()
	if !shutdown {
		r.finishSchedule(run, a)
	}
}

func (r *ChainRunner) finishSchedule(run *ChainRun, a *scheduleActivation) {
	if r.schedules != nil {
		if err := r.schedules.Remove(run.Id); err != nil {
			boards.LogChainRun.Warn("cannot remove recurring schedule", "run", run.Id, "error", err)
		}
	}
	if err := r.mark(run, func() (*boards.BoardContent, error) {
		return r.Boards.Finish(a.Handle, a.Node, a.ID, boards.PlayResult{Status: boards.FlowNodeStatusReady})
	}); err != nil {
		r.LogNote(run, a.Node, "", runstate.NoticeWarning, "Could not release the Scheduler: "+err.Error())
	}
	r.end(run, r.stoppedReason(run))
}

// Record a successful occurrence under the same claim so joins and task inputs
// see a fresh completion. Each successor starts in its own run.
func (r *ChainRunner) fireSchedule(ctx context.Context, run *ChainRun, a *scheduleActivation) bool {
	var board *boards.BoardContent
	err := r.mark(run, func() (*boards.BoardContent, error) {
		var err error
		board, err = r.Boards.Finish(a.Handle, a.Node, a.ID, boards.PlayResult{
			Status: boards.FlowNodeStatusDone, Output: a.Input, RepeatAt: a.At,
		})
		return board, err
	})
	if err != nil {
		var refusal *httpkit.HTTPError
		if errors.As(err, &refusal) && (refusal.Status == http.StatusBadRequest || refusal.Status == http.StatusNotFound || refusal.Status == http.StatusConflict) {
			r.say(run, runstate.NoticeWarning, "The Scheduler changed or lost its claim. Check its settings and press Play again.")
			return false
		}
		r.say(run, runstate.NoticeWarning, "Skipped this occurrence because the board could not be updated. "+err.Error())
		return true
	}
	r.LogNote(run, a.Node, "", runstate.NoticeInfo, "Scheduler occurrence completed.")
	if ctx.Err() != nil || r.stopping(run) {
		return false
	}
	board = board.Active()
	node := board.FlowNode(a.Node)
	if !a.matches(node) || !node.Settings.MatchesRunner(r.cfg.CurrentRunnerID()) {
		r.say(run, runstate.NoticeWarning, "The Scheduler changed. Check its settings and press Play again.")
		return false
	}
	if err := board.ConnectionError(node.ID); err != nil {
		r.say(run, runstate.NoticeWarning, fmt.Sprintf("Skipped this occurrence of “%s”. %s", node.Title, err))
		return true
	}
	r.walked(run, a.Node)
	r.forkBranches(run, board, *node, a.Input)
	return true
}
