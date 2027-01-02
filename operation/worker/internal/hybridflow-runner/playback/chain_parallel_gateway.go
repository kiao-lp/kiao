package playback

import (
	"encoding/json"
	"errors"
	"fmt"
	"kiao/worker/internal/core/http"
	idgen "kiao/worker/internal/core/ids"
	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	harnessfaults "kiao/worker/internal/hybridflow-runner/harnesses/faults"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
	"net/http"
	"slices"
	"strings"
	"time"
)

// playParallelGateway ends early arrivals. The last arrival claims the flow node and
// starts its outgoing branches independently. The atomic claim settles simultaneous arrivals.
func (r *ChainRunner) playParallelGateway(
	run *ChainRun, node pkgBoards.FlowNode, out PlayOneOutcome,
) (PlayOneOutcome, *harnessfaults.TurnFault) {
	board, err := r.read(run.Handle)
	if err != nil {
		r.say(run, runstate.NoticeError, "The board could not be read, so the play stops here: "+err.Error())
		out.Round = roundStop
		return out, nil
	}
	at := board.FlowNode(node.ID)
	if at == nil {
		r.say(run, runstate.NoticeError, "The play stopped because the parallel gateway is no longer on the board.")
		out.Round = roundStop
		return out, nil
	}
	r.Mu.Lock()
	afterPredecessor := run.afterPredecessor || len(run.trail) > 0
	r.Mu.Unlock()
	if waiting := board.PendingParallelGatewayInputs(*at, afterPredecessor); len(waiting) > 0 {
		r.LogChain(run, at.ID, ChainRunChainDecision{Done: *at, Decision: chainRunChainParallelGatewayWaiting})
		r.say(run, runstate.NoticeInfo, fmt.Sprintf("“%s” waits for %s; this branch ends here.",
			at.Title, strings.Join(waiting, ", ")))
		out.Round, out.branchComplete = roundStop, true
		return out, nil
	}
	input := board.Input(at.ID)
	// A direct Play may already hold this flow node. The atomic claim handles that case and
	// ensures a single winner when branches arrive together.
	r.setState(run, at.ID, "", ChainRunStatePlaying)
	if err := r.mark(run, func() (*pkgBoards.BoardContent, error) {
		return r.startNode(run, *at, afterPredecessor)
	}); err != nil {
		var refused *httpkit.HTTPError
		if errors.As(err, &refused) && refused.Status == http.StatusConflict {
			out.branchComplete = true
			r.LogChain(run, at.ID, ChainRunChainDecision{Done: *at, Decision: chainRunChainHeld})
			r.say(run, runstate.NoticeInfo, fmt.Sprintf("“%s” could not fire: %s. This branch ends here.", at.Title, refused.Msg))
		} else {
			r.say(run, runstate.NoticeError, "The board could not be written, so the play stops here: "+err.Error())
		}
		out.Round = roundStop
		return out, nil
	}
	if err := r.mark(run, func() (*pkgBoards.BoardContent, error) {
		return r.Boards.Finish(run.Handle, at.ID, run.Id, pkgBoards.PlayResult{Status: pkgBoards.FlowNodeStatusDone, Output: input})
	}); err != nil {
		r.say(run, runstate.NoticeError, "The board could not be written, so the play stops here: "+err.Error())
		out.Round = roundStop
		return out, nil
	}
	// A fast branch can return to the gateway while this run is still dispatching
	// branches. The store has released the claim, so release the local reservation too.
	r.Mu.Lock()
	run.forking = true
	r.flowNodeReleasedLocked()
	r.Mu.Unlock()
	r.walked(run, at.ID)

	// The branches, read off the board as it stands after the firing: a chain is edited under a
	// run like everything else on one.
	board, err = r.read(run.Handle)
	if err != nil {
		r.say(run, runstate.NoticeError, "The board could not be read, so the play stops here: "+err.Error())
		out.Round = roundStop
		return out, nil
	}
	fired := board.FlowNode(at.ID)
	if fired == nil {
		r.say(run, runstate.NoticeWarning, fmt.Sprintf("“%s” fired and left the board; the play ends here.",
			out.Title))
		out.Round = roundStop
		return out, nil
	}
	out.branchComplete = r.forkBranches(run, board, *fired, input)
	out.Round = roundStop
	return out, nil
}

// forkBranches checks and starts each outgoing branch independently.
// An ineligible branch raises its own notice and leaves the others available.
func (r *ChainRunner) forkBranches(run *ChainRun, board *pkgBoards.BoardContent, node pkgBoards.FlowNode, output json.RawMessage) bool {
	var started []string
	manual := 0
	recurring := node.Type == pkgBoards.FlowNodeTypeScheduler
	branches := board.SuccessorsOf(node)
	for _, next := range branches {
		branch := next
		if recurring && (branch.Run != "" || branch.Status == pkgBoards.FlowNodeStatusRunning) {
			if branch.Type != pkgBoards.FlowNodeTypeScheduler || !r.orphanedSchedulerClaim(branch.Run) {
				r.say(run, runstate.NoticeWarning, fmt.Sprintf("Skipped this occurrence. “%s” is already running.", branch.Title))
				return false
			}
		}
		if branch.IsManualTask() {
			if err := r.mark(run, func() (*pkgBoards.BoardContent, error) { return r.Boards.Todo(run.Handle, branch.ID) }); err != nil {
				r.say(run, runstate.NoticeError, fmt.Sprintf("“%s” could not be marked to do: %s", branch.Title, err.Error()))
			} else {
				manual++
				r.say(run, runstate.NoticeInfo, fmt.Sprintf("“%s” is to do.", branch.Title))
			}
			continue
		}
		switch {
		case !branch.Runnable():
			r.LogChain(run, node.ID, ChainRunChainDecision{
				Done: node, NextID: branch.ID, ToFolder: branch.Settings.FolderPath(),
				Decision: chainRunChainNextUnplayable,
			})
			r.say(run, runstate.NoticeWarning, fmt.Sprintf("“%s” cannot be played as it stands;"+
				" no branch starts there.", branch.Title))
			continue
		case !branch.HasWork():
			r.LogChain(run, node.ID, ChainRunChainDecision{
				Done: node, NextID: branch.ID, ToFolder: branch.Settings.FolderPath(),
				Decision: chainRunChainNextEmpty,
			})
			r.say(run, runstate.NoticeWarning, fmt.Sprintf("“%s” has nothing to send;"+
				" no branch starts there.", branch.Title))
			continue
		}
		if err := checkAIPlayContext(board, &branch); err != nil {
			r.LogChain(run, node.ID, ChainRunChainDecision{
				Done: node, NextID: branch.ID, Decision: chainRunChainNextUnplayable,
			})
			r.say(run, runstate.NoticeWarning, fmt.Sprintf("“%s” cannot be played: %s", branch.Title, err))
			continue
		}
		var input *json.RawMessage
		if branch.Type == pkgBoards.FlowNodeTypeExclusiveGateway || !branch.Settings.MatchesRunner(r.cfg.CurrentRunnerID()) {
			input = &output
		}
		if held := r.holderOf(run.Handle, branch.ID); held != "" && input == nil {
			r.LogChain(run, node.ID, ChainRunChainDecision{
				Done: node, NextID: branch.ID, ToFolder: branch.Settings.FolderPath(),
				Holder: held, Decision: chainRunChainHeld,
			})
			r.say(run, runstate.NoticeWarning, fmt.Sprintf("“%s” is already being played by “%s”;"+
				" no branch starts there.", branch.Title, held))
			continue
		}
		// A flow node a run died holding is taken back first, so the branch meets a free flow node rather
		// than the run that is gone.
		if input == nil {
			freed, err := r.reclaim(run.Handle, board, branch.ID)
			if err != nil {
				r.say(run, runstate.NoticeError, fmt.Sprintf("“%s” could not be freed for its branch: %s",
					branch.Title, err.Error()))
				continue
			}
			board = freed
			if at := board.FlowNode(branch.ID); at != nil {
				branch = *at
			}
		}
		decision := chainRunChainParallelGatewayForked
		if recurring {
			decision = "scheduler-fired"
		}
		r.LogChain(run, node.ID, ChainRunChainDecision{
			Done: node, NextID: branch.ID, ToFolder: branch.Settings.FolderPath(),
			Chat: branch.ChatForPlay(), Decision: decision,
		})
		if r.forkRun(run, board, branch.ID, input) {
			started = append(started, "“"+branch.Title+"”")
		}
	}
	if recurring {
		if len(branches) == 0 {
			r.say(run, runstate.NoticeWarning, "The Scheduler has no active successor. Link a flow node for the next occurrence.")
		} else if len(started) > 0 {
			r.say(run, runstate.NoticeInfo, fmt.Sprintf("“%s” started %s.", node.Title, started[0]))
		}
		return len(started)+manual == len(branches)
	}
	switch {
	case len(branches) == 0:
		r.LogChain(run, node.ID, ChainRunChainDecision{Done: node, Decision: ChainRunChainEnd})
		r.say(run, runstate.NoticeInfo, fmt.Sprintf("“%s” fired its last flow node, “%s”; the play is done.",
			r.nameOf(run), node.Title))
	case len(started) == 0:
		r.say(run, runstate.NoticeWarning, fmt.Sprintf("“%s” fired, and no branch started.", node.Title))
	case len(started) == 1:
		r.say(run, runstate.NoticeInfo, fmt.Sprintf("“%s” fired one branch: %s.", node.Title, started[0]))
	default:
		r.say(run, runstate.NoticeInfo, fmt.Sprintf("“%s” fired %d branches: %s.",
			node.Title, len(started), strings.Join(started, ", ")))
	}
	return len(started)+manual == len(branches)
}

// forkRun creates an independent run with the parent's owner and copied trail.
func (r *ChainRunner) forkRun(parent *ChainRun, board *pkgBoards.BoardContent, startID string, input *json.RawMessage) bool {
	r.Mu.Lock()
	if r.closing || parent.stopping || parent.gone || (parent.recurring && r.holder(parent.Handle, startID) != nil) {
		r.Mu.Unlock()
		return false
	}
	trail := append([]string(nil), parent.trail...)
	name, owner := parent.Name, parent.Owner
	originName := parent.originName
	if originName == "" {
		originName = name
	}
	// A new pass can reuse the original prefix instead of extending it on every loop.
	if slices.Contains(trail, startID) {
		name = originName
	}
	chat := ""
	if at := board.FlowNode(startID); at != nil {
		chat = at.ChatForPlay()
	}
	child := &ChainRun{
		Id:             "run-" + idgen.NowMillisStr() + "-" + idgen.RandID()[:4],
		Name:           name + " / " + startTitle(board, startID),
		originName:     originName,
		Handle:         parent.Handle,
		boardAddress:   parent.boardAddress,
		Owner:          owner,
		RootFlowNodeID: startID,
		FlowNodeID:     startID,
		Chat:           chat,
		input:          input,
		trail:          trail,
		State:          ChainRunStatePlaying,
		startedAt:      time.Now(),
	}
	if input != nil {
		child.State = ChainRunStateQueued
	}
	if parent.called != nil {
		child.called = parent.called
		child.called.pending++
	}
	if parent.received != nil {
		child.received = &receivedRun{parentID: parent.Id}
	}
	execution := r.startLocked(child, board, playHow{})
	r.Mu.Unlock()

	pkgBoards.LogChainRun.Info("branch started", "run", child.Id, "name", child.Name,
		"board", child.Handle, "flowNode", startID, "chat", chat)
	r.runLogs.Create(child.Id, child.Name, child.Handle, startID, owner.User, child.startedAt)
	r.announce(nil)
	go r.loop(child, execution)
	return true
}

// startTitle names a branch after its flow node, falling back to its id.
func startTitle(board *pkgBoards.BoardContent, startID string) string {
	if at := board.FlowNode(startID); at != nil && strings.TrimSpace(at.Title) != "" {
		return strings.TrimSpace(at.Title)
	}
	return startID
}
