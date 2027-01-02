package playback

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"

	"kiao/worker/internal/hybridflow-runner/boards"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
)

// A run can suspend and resume, fork or leave the registry before the caller
// wakes. Track this invocation independently of run IDs and loop lifetimes.
type calledChain struct {
	callers []string
	pending int
	failed  bool
	done    chan struct{}
}

func (c *calledChain) recursive(id string) bool {
	return slices.Contains(c.callers, id)
}

// The runner lock serializes branch registration and terminal results.
func (c *calledChain) finish(success bool) {
	c.failed = c.failed || !success
	c.pending--
	if c.pending == 0 {
		close(c.done)
	}
}

type calledStart struct {
	chain   *calledChain
	value   json.RawMessage
	started chan bool
}

func (r *ChainRunner) playCall(ctx context.Context, run *ChainRun, node boards.FlowNode, input json.RawMessage, out PlayOneOutcome) PlayOneOutcome {
	out.Round = roundStop
	if err := r.callStart(ctx, run, node, input); err != nil {
		if !r.stopping(run) && ctx.Err() == nil {
			r.say(run, runstate.NoticeError, fmt.Sprintf("Call task “%s” failed. %s", node.Title, err))
			r.fail(run, node.ID)
		}
		return out
	}
	if r.stopping(run) || ctx.Err() != nil {
		return out
	}
	return r.completeAutomatic(run, node.ID, input, out)
}

func (r *ChainRunner) callStart(ctx context.Context, run *ChainRun, node boards.FlowNode, input json.RawMessage) error {
	options := node.Call
	if !options.Valid() {
		return fmt.Errorf("Choose a start event and a value to pass.")
	}
	handle, err := r.Boards.FlowNodeBoard(ctx, options.StartID)
	if err != nil {
		return fmt.Errorf("Could not find the start event. Check the selected event. %w", err)
	}
	if r.stopping(run) || ctx.Err() != nil {
		return context.Canceled
	}
	chain := &calledChain{pending: 1, done: make(chan struct{})}
	if run.called != nil {
		chain.callers = slices.Clone(run.called.callers)
	}
	chain.callers = append(chain.callers, node.ID)
	call := &calledStart{chain: chain, started: make(chan bool, 1)}
	switch options.Value {
	case "input":
		call.value = input
	case "description":
		call.value, _ = json.Marshal(node.Body)
	}
	child, err := r.playRequest(run.Owner, runstate.PlayChainRunRequestDto{
		Handle: handle, FlowNodeID: options.StartID, Name: run.Name,
	}, playHow{call: call})
	if err != nil {
		return err
	}
	r.LogNote(run, node.ID, "", runstate.NoticeInfo, "Called "+child.Name+" ("+child.ID+")")
	select {
	case started := <-call.started:
		if !started {
			return fmt.Errorf("The start event failed. Check run “%s”.", child.Name)
		}
	case <-ctx.Done():
		return ctx.Err()
	case <-run.waking():
		return context.Canceled
	}
	if options.Wait {
		select {
		case <-chain.done:
			if chain.failed {
				return fmt.Errorf("The called chain stopped before completing successfully. Check run “%s”.", child.Name)
			}
		case <-ctx.Done():
			return ctx.Err()
		case <-run.waking():
			return context.Canceled
		}
	}
	return nil
}
