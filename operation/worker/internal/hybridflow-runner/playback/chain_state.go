package playback

import (
	"context"
	"encoding/json"
	"kiao/worker/internal/core/access"
	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
	"sync"
	"time"
)

// A flow node turn is running or being prepared.
const ChainRunStatePlaying = "playing"

// An exclusive arrival is waiting for a flow node held by another local run.
const ChainRunStateQueued = "queued"

// The completed AI flow node is compacting its conversation before handover.
const chainRunStateCompacting = "compacting"

// A transient failure holds the flow node until retryAt, then resends its prompt.
const ChainRunStateWaiting = "waiting"

// A usage limit holds the flow node until retryAt, then resumes its interrupted turn.
const ChainRunStateRefreshing = "refreshing"

// A Scheduler waits for its next deadline.
const ChainRunStateScheduled = "scheduled"

const ChainRunStatePolling = "polling"

// Stop was requested; the current turn is allowed to settle.
const chainRunStateStopping = "stopping"

// An interrupted turn keeps its flow node and chat available for Resume.
const ChainRunStateSuspended = "suspended"

// An ended run holds no flow node. A failed AI task can take another prompt while retained.
const ChainRunStateEnded = "ended"

// ChainRun is the state shared by the loop, lifecycle requests and observers.
// ChainRunner.Mu protects mutable fields; snapshots copy them for transport. Id, Name, Handle
// and RootFlowNodeID are fixed at registration. Owner is fixed for each execution.
type ChainRun struct {
	Id string
	// Name distinguishes runs of the same board.
	Name string
	// originName keeps the original name for branches that loop back.
	originName string
	// A called chain includes its parallel branches and survives suspended turns.
	called *calledChain
	// Handle identifies the board across writes. boardAddress carries the requested handle for display.
	Handle string
	Owner  access.Identity

	boardAddress string
	runnerID     string
	remoteRunID  string
	// received is present only on the worker executing a delegated segment.
	received *receivedRun

	// RootFlowNodeID is the restart point.
	RootFlowNodeID string
	// afterPredecessor identifies a run started by the submission of a Human task.
	afterPredecessor bool
	expectedProfile  string // profile requested for the root script at Play
	// input retains the current activation's output across interruptions and failed turns.
	input *json.RawMessage
	// trail records the first completion of each flow node, including a branch's ancestors.
	trail []string
	// chain combines the trail, current flow node and forecast, refreshed after board operations.
	chain []runstate.HarnessChainRunFlowNodeDto

	// flowNodeID is the flow node being played or compacted after completion.
	FlowNodeID string
	// Chat is empty before conversation creation and on flow nodes without a turn.
	Chat  string
	State string
	// The active AI task's workflow and authored assignments survive turn resumption.
	workflow  taskWorkflow
	retryAt   time.Time
	startedAt time.Time
	// documentAt invalidates clients' board copies after a write.
	documentAt time.Time
	// endedAt is zero until completion.
	endedAt time.Time
	// ending retains the last notice or explicit stop reason for snapshots and logs.
	ending string
	// gone abandons the execution or removes an ended run from the registry.
	gone bool
	// stopping prevents successors after Stop or a chat interruption.
	stopping bool
	// ended distinguishes an explicit Stop from a resumable chat interruption.
	ended bool
	// failedTask records an error this run filed against its own AI conversation.
	failedTask bool

	// forking releases the local reservation of a completed parallel gateway.
	forking bool
	// recurring keeps the claim and saved activation across worker shutdown.
	recurring bool
	// cancel abandons the execution. Stop uses wake and lets a running turn settle.
	cancel context.CancelFunc
	// Done belongs to one execution and closes after its final writes and notifications.
	// Resume and Restart wait for it before reusing this run's mutable state.
	Done chan struct{}

	// wake interrupts waits while allowing the held flow node to be marked on exit.
	// Only wakeMu protects the signal. When both locks are needed, Mu comes first.
	wakeMu sync.Mutex
	woken  bool
	wake   chan struct{}
}

// resumeStatus identifies the only task status this request may reclaim. Requires Mu.
func (run *ChainRun) resumeStatus(withPrompt bool) string {
	if run == nil || run.gone || run.ended {
		return ""
	}
	if run.State == ChainRunStateSuspended && run.remoteRunID == "" {
		return pkgBoards.FlowNodeStatusInterrupted
	}
	if withPrompt && run.State == ChainRunStateEnded && run.failedTask {
		return pkgBoards.FlowNodeStatusError
	}
	return ""
}

func (run *ChainRun) discardTask() {
	run.failedTask = false
	run.workflow = taskWorkflow{}
	run.input = nil
}

// wakeUp closes the execution's wake signal once.
func (run *ChainRun) wakeUp() {
	run.wakeMu.Lock()
	defer run.wakeMu.Unlock()
	if !run.woken {
		run.woken = true
		close(run.wake)
	}
}

// waking reads the current execution's wake signal.
func (run *ChainRun) waking() <-chan struct{} {
	run.wakeMu.Lock()
	defer run.wakeMu.Unlock()
	return run.wake
}

// freshWake arms a fresh signal at activation, under Mu then wakeMu.
func (run *ChainRun) freshWake() {
	run.wakeMu.Lock()
	defer run.wakeMu.Unlock()
	run.woken = false
	run.wake = make(chan struct{})
}

// Snapshots copies shared state under Mu, oldest run first.
func (r *ChainRunner) Snapshots() []*runstate.HarnessChainRunDto {
	r.Mu.Lock()
	defer r.Mu.Unlock()
	return r.snapshotsLocked()
}

func (r *ChainRunner) snapshotsLocked() []*runstate.HarnessChainRunDto {
	out := make([]*runstate.HarnessChainRunDto, 0, len(r.Runs))
	for _, run := range r.Runs {
		out = append(out, snapshotOf(run))
	}
	return out
}

// snapshotOf copies a run under Mu; transport never receives the mutable run.
func snapshotOf(run *ChainRun) *runstate.HarnessChainRunDto {
	dto := &runstate.HarnessChainRunDto{
		ID:                  run.Id,
		RunnerID:            run.runnerID,
		RemoteRunID:         run.remoteRunID,
		Name:                run.Name,
		Handle:              run.Handle,
		RootFlowNodeID:      run.RootFlowNodeID,
		FlowNodeID:          run.FlowNodeID,
		Chat:                run.Chat,
		State:               run.State,
		CanResumeWithPrompt: run.resumeStatus(true) != "",
		StartedAt:           run.startedAt.UnixMilli(),
		Ending:              run.ending,
	}
	if run.boardAddress != "" {
		dto.Handle = run.boardAddress
		dto.BoardID = run.Handle
	}
	// The times are left out rather than sent as the epoch of a zero time, which is a date in year
	// one and reads, to a client comparing it, as a board written long ago.
	if !run.retryAt.IsZero() {
		dto.RetryAt = run.retryAt.UnixMilli()
	}
	if !run.documentAt.IsZero() {
		dto.DocumentAt = run.documentAt.UnixMilli()
	}
	if !run.endedAt.IsZero() {
		dto.EndedAt = run.endedAt.UnixMilli()
	}
	if len(run.chain) > 0 {
		dto.FlowNodes = append([]runstate.HarnessChainRunFlowNodeDto(nil), run.chain...)
	}
	return dto
}

// announce broadcasts snapshots and an optional run-authored notice.
func (r *ChainRunner) announce(notice *runstate.HarnessChainRunNoticeDto) {
	if r.Hub == nil {
		return
	}
	frame := map[string]any{"type": "chainRun", "runs": r.Snapshots()}
	if notice != nil {
		frame["notice"] = notice
	}
	r.Hub.NotifyRegistry(frame)
}

// say keeps the last notice as the ending, logs it and broadcasts it with the run name.
func (r *ChainRunner) say(run *ChainRun, level, text string) {
	r.sayNotice(run, runstate.HarnessChainRunNoticeDto{Level: level, Text: text})
}

func (r *ChainRunner) sayNotice(run *ChainRun, notice runstate.HarnessChainRunNoticeDto) {
	r.Mu.Lock()
	notice.ChainRun = run.Name
	flowNodeID, chat := run.FlowNodeID, run.Chat
	run.ending = notice.Text
	r.Mu.Unlock()
	// Filed as well as shown: a toast is gone in seconds, and the run's log is what says
	// afterwards what it decided.
	r.LogNote(run, flowNodeID, chat, notice.Level, notice.Text)
	notice.At = time.Now().UnixMilli()
	r.announce(&notice)
}

// setState publishes the flow node, chat and state together. A concurrent Stop keeps playing
// visible as stopping; an abandoned run cannot change state here.
func (r *ChainRunner) setState(run *ChainRun, flowNodeID, chat, state string) {
	r.Mu.Lock()
	moved := !run.gone
	if moved {
		if run.FlowNodeID != flowNodeID {
			r.flowNodeReleasedLocked()
		}
		run.FlowNodeID, run.Chat = flowNodeID, chat
		run.State = state
		if state != ChainRunStateWaiting && state != ChainRunStateRefreshing {
			run.retryAt = time.Time{}
		}
		if run.stopping && (state == ChainRunStatePlaying || state == ChainRunStatePolling) {
			run.State = chainRunStateStopping
		}
		markChain(run)
	}
	atFlowNode, atChat, atState := run.FlowNodeID, run.Chat, run.State
	r.Mu.Unlock()
	if moved {
		r.LogState(run, atFlowNode, atChat, atState)
	}
	r.announce(nil)
}

// markChain updates current and played markers under Mu. Board-derived titles and statuses
// are refreshed only after board reads and writes.
func markChain(run *ChainRun) {
	played := map[string]bool{}
	for _, id := range run.trail {
		played[id] = true
	}
	live := run.State != ChainRunStateEnded
	for i := range run.chain {
		run.chain[i].Played = played[run.chain[i].ID]
		run.chain[i].Current = live && run.chain[i].ID == run.FlowNodeID
	}
}

// end publishes completion and persists its log before exposing ended state.
// An empty reason keeps the last notice as the ending.
func (r *ChainRunner) end(run *ChainRun, reason string) {
	r.endWithResult(run, reason, false)
}

func (r *ChainRunner) endWithResult(run *ChainRun, reason string, success bool) {
	r.Mu.Lock()
	moved := run.State != ChainRunStateEnded
	if moved {
		if run.received != nil {
			run.received.success = success && !run.ended && !run.gone
		}
		run.State = ChainRunStateEnded
		run.recurring = false
		r.flowNodeReleasedLocked()
		run.endedAt = time.Now()
		run.retryAt = time.Time{}
		run.stopping = false
		if run.resumeStatus(true) == "" {
			run.discardTask()
		}
		if reason != "" {
			run.ending = reason
		}
		markChain(run)
	}
	r.evictLocked()
	if moved {
		// Filed before the lock is released: a run that reads as ended has filed its ending,
		// so nothing ever observes an end the log does not explain yet. The one place this
		// half does file I/O under a lock, and it is once per run.
		r.LogState(run, run.FlowNodeID, run.Chat, ChainRunStateEnded)
		r.runLogs.Finish(run.Id, ChainRunStateEnded, run.ending, run.endedAt)
		if run.called != nil {
			run.called.finish(success && !run.ended && !run.gone)
			run.called = nil
		}
	}
	r.Mu.Unlock()
	r.announce(nil)
}

// A user-requested stop records an ending without raising another notice.
const chainRunStopped = "Stopped."

// suspend keeps the run where it stopped, so that saying something in its chat picks it back up.
func (r *ChainRunner) suspend(run *ChainRun, flowNodeID, chat string) {
	r.Mu.Lock()
	if run.gone || run.ended {
		r.Mu.Unlock()
		r.end(run, chainRunStopped)
		return
	}
	run.FlowNodeID, run.Chat = flowNodeID, chat
	run.State = ChainRunStateSuspended
	run.stopping = false
	run.retryAt = time.Time{}
	markChain(run)
	r.Mu.Unlock()
	r.announce(nil)
	r.LogState(run, flowNodeID, chat, ChainRunStateSuspended)
	// A conversation deleted under the run cannot be resumed into, and a suspended run pointing at one
	// would offer the user a choice with nothing behind it.
	meta, err := r.convs.Get(chat)
	if err != nil {
		pkgBoards.LogChainRun.Info("run ended: its conversation is gone", "run", run.Id, "conversation", chat)
		r.end(run, "")
		return
	}
	pkgBoards.LogChainRun.Info("run suspended", "run", run.Id, "flowNode", flowNodeID, "chat", chat)
	if meta.PendingFormID != "" {
		r.say(run, runstate.NoticeInfo, "Answer or dismiss the form in this conversation to continue the task.")
		return
	}
	r.say(run, runstate.NoticeInfo, "The turn was stopped, so the play stopped with it. "+
		"Send a message in this chat to pick it back up.")
}

// stoppedReason overrides the last notice only when Stop was explicitly requested.
func (r *ChainRunner) stoppedReason(run *ChainRun) string {
	r.Mu.Lock()
	defer r.Mu.Unlock()
	if run.ended {
		return chainRunStopped
	}
	return ""
}

// nameOf reads the run name under Mu.
func (r *ChainRunner) nameOf(run *ChainRun) string {
	r.Mu.Lock()
	defer r.Mu.Unlock()
	return run.Name
}

// chatOf reads the current chat under Mu.
func (r *ChainRunner) chatOf(run *ChainRun) string {
	r.Mu.Lock()
	defer r.Mu.Unlock()
	return run.Chat
}

// walked records completion once in the shared trail and updates snapshot markers.
func (r *ChainRunner) walked(run *ChainRun, flowNodeID string) {
	r.Mu.Lock()
	defer r.Mu.Unlock()
	for _, id := range run.trail {
		if id == flowNodeID {
			return
		}
	}
	run.trail = append(run.trail, flowNodeID)
	markChain(run)
}

// holderOf reads the name of a flow node's live run under Mu.
func (r *ChainRunner) holderOf(handle, flowNodeID string) string {
	r.Mu.Lock()
	defer r.Mu.Unlock()
	if held := r.holder(handle, flowNodeID); held != nil {
		return held.Name
	}
	return ""
}

// stopping includes both a requested stop and abandonment.
func (r *ChainRunner) stopping(run *ChainRun) bool {
	r.Mu.Lock()
	defer r.Mu.Unlock()
	return run.gone || run.stopping
}
