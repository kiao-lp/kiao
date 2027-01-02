package playback

import (
	"context"
	"errors"
	"net/http"
	"time"

	"kiao/worker/internal/core/http"
	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
)

// A store with offline support can explicitly require a live claim.
// Other BoardStore implementations already claim synchronously.
type liveClaimer interface {
	StartLive(handle, node, run string, arriving bool) (*pkgBoards.BoardContent, error)
}

func (r *ChainRunner) startNode(run *ChainRun, node pkgBoards.FlowNode, arriving bool) (*pkgBoards.BoardContent, error) {
	if store, ok := r.Boards.(liveClaimer); ok && (run.received != nil || node.Settings.Runner != "") {
		return store.StartLive(run.Handle, node.ID, run.Id, arriving)
	}
	return r.Boards.Start(run.Handle, node.ID, run.Id, arriving)
}

// reserveCard moves an exclusive arrival to the next flow node without taking a
// flow node that another local run is using. A queued run holds no flow node.
func (r *ChainRunner) reserveFlowNode(ctx context.Context, run *ChainRun, step chainStep) bool {
	for {
		r.Mu.Lock()
		if run.gone || run.stopping || ctx.Err() != nil {
			r.Mu.Unlock()
			return false
		}
		held := r.holder(run.Handle, step.flowNodeID)
		if held == nil || held == run {
			if run.FlowNodeID != step.flowNodeID {
				r.flowNodeReleasedLocked()
			}
			run.FlowNodeID, run.Chat, run.input = step.flowNodeID, step.chat, step.input
			if run.State == ChainRunStateQueued {
				run.State = ChainRunStatePlaying
			}
			markChain(run)
			r.Mu.Unlock()
			return true
		}
		moved := run.State != ChainRunStateQueued || run.FlowNodeID != step.flowNodeID
		if moved {
			run.FlowNodeID, run.Chat, run.State = step.flowNodeID, "", ChainRunStateQueued
			markChain(run)
			r.flowNodeReleasedLocked()
		}
		if r.flowNodeReleased == nil {
			r.flowNodeReleased = make(chan struct{})
		}
		released := r.flowNodeReleased
		r.Mu.Unlock()
		if moved {
			r.LogState(run, step.flowNodeID, "", ChainRunStateQueued)
			r.announce(nil)
		}

		select {
		case <-released:
		case <-run.waking():
			return false
		case <-ctx.Done():
			return false
		}
	}
}

// flowNodeReleasedLocked wakes queued runs after a local reservation is released.
func (r *ChainRunner) flowNodeReleasedLocked() {
	if r.flowNodeReleased != nil {
		close(r.flowNodeReleased)
		r.flowNodeReleased = nil
	}
}

// claimCard also honours ownership on other runners. Only an exclusive
// arrival retries a conflict, and the store still arbitrates each attempt.
func (r *ChainRunner) claimFlowNode(ctx context.Context, run *ChainRun, wait bool, take func() (*pkgBoards.BoardContent, error)) (*pkgBoards.BoardContent, error) {
	for {
		if wait && (r.stopping(run) || ctx.Err() != nil) {
			return nil, context.Canceled
		}
		var board *pkgBoards.BoardContent
		err := r.mark(run, func() (*pkgBoards.BoardContent, error) {
			var err error
			board, err = take()
			if err == nil {
				r.supersedeFailedAttempts(run)
			}
			return board, err
		})
		var refusal *httpkit.HTTPError
		if !wait || !errors.As(err, &refusal) || refusal.Status != http.StatusConflict {
			return board, err
		}
		// A link can be reassigned between the read and the locked claim.
		// Waiting cannot turn a foreign assignment into a local reservation.
		r.Mu.Lock()
		at := run.FlowNodeID
		r.Mu.Unlock()
		latest, readErr := r.read(run.Handle)
		if readErr != nil {
			return nil, readErr
		}
		if node := latest.FlowNode(at); node == nil || !node.Settings.MatchesRunner(r.cfg.CurrentRunnerID()) {
			return nil, err
		}
		timer := time.NewTimer(time.Second)
		select {
		case <-timer.C:
		case <-run.waking():
			timer.Stop()
			return nil, context.Canceled
		case <-ctx.Done():
			timer.Stop()
			return nil, ctx.Err()
		}
	}
}

// A later claim of this task supersedes older attempts even when it reuses the chat.
func (r *ChainRunner) supersedeFailedAttempts(run *ChainRun) {
	r.Mu.Lock()
	defer r.Mu.Unlock()
	for _, prior := range r.Runs {
		if prior.failedTask && prior.State == ChainRunStateEnded && prior.Handle == run.Handle && prior.FlowNodeID == run.FlowNodeID {
			prior.discardTask()
		}
	}
}
