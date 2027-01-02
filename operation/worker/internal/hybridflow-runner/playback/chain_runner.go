package playback

import (
	"context"
	"encoding/json"
	"errors"
	"kiao/worker/internal/core/access"
	"kiao/worker/internal/core/filesystem"
	"kiao/worker/internal/core/http"
	idgen "kiao/worker/internal/core/ids"
	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	"kiao/worker/internal/hybridflow-runner/conversations"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
	"kiao/worker/internal/hybridflow-runner/terminals"
	"kiao/worker/internal/hybridflow-runner/turns"
	turnevents "kiao/worker/internal/hybridflow-runner/turns/events"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Retain this many ended runs alongside all live runs.
const chainRunsKept = 20

// Resume allows the user message, arriving separately over WebSocket, to start a turn.
const chainRunResumeWindow = 30 * time.Second

// Allow shutdown notifications to reach clients before turning off the machine.
const chainRunShutdownGrace = 3 * time.Second

type groupFolderStorage interface {
	PrepareFolder(ctx context.Context, folder string, sources []string) error
	PrepareOwnedFolder(ctx context.Context, folder string, sources []string, owner string) error
	DeleteOwnedFolder(ctx context.Context, folder, owner string) error
}

// ChainRunner owns the run registry and coordinates board playback through its ports.
type ChainRunner struct {
	Hub          TurnExecutor
	convs        *conversations.ConversationStore
	cfg          *runnerconfig.Config
	groupFolders groupFolderStorage

	// BoardStore owns flow node claims and mutations. Nil refuses all playback.
	Boards    pkgBoards.BoardStore
	CardTests CardTestAttempts

	// Agents resolves managed agent ids through hybridflow-store.
	// Without a resolver only legacy harness/model flow nodes can play.
	Agents pkgBoards.AgentResolver

	// Relay is optional. Without one, foreign assignments are refused.
	Relay RunnerRelay
	// Runners resolves the identities registered in the shared store.
	Runners pkgBoards.RunnerResolver

	schedules scheduleStore
	// Log writes are nil-safe and best-effort, independent of execution success.
	runLogs   *ChainRunLogStore
	Terminals *terminals.Store

	// Timing and retry policy are fixed at assembly. Tests can shorten waits.
	RetryWait     time.Duration
	RetryLimit    int
	ResumeWindow  time.Duration
	ShutdownGrace time.Duration
	RefreshLeeway time.Duration
	UsageInterval time.Duration

	// Shutdown is nil when the deployment cannot turn off its machine.
	Shutdown func() error

	// Mu protects registry membership and mutable run state, including snapshots.
	Mu      sync.Mutex
	closing bool
	// Runs retains live and recent ended runs, oldest first.
	Runs []*ChainRun
	// Closed under Mu when a local run leaves its flow node.
	flowNodeReleased chan struct{}
}

func NewChainRunner(cfg *runnerconfig.Config, hub TurnExecutor, convs *conversations.ConversationStore, boards pkgBoards.BoardStore, agents pkgBoards.AgentResolver, runners pkgBoards.RunnerResolver) *ChainRunner {
	var runLogs *ChainRunLogStore
	var schedules scheduleStore
	var terminalStore *terminals.Store
	var groupFolders groupFolderStorage
	if cfg != nil && cfg.Config != nil {
		runLogs = NewChainRunLogStore(cfg.StatePath)
		groupFolders = filesystem.NewStorage(cfg.DCMSRoot, cfg.StatePath)
		if cfg.StatePath != "" {
			schedules = localSchedules(cfg.StatePath)
			terminalStore = terminals.NewStore(cfg.StatePath, cfg.DCMSRoot)
			terminalStore.Containers = cfg.Containers
		}
	}
	return &ChainRunner{
		Hub: hub, convs: convs, Boards: boards, Agents: agents, Runners: runners, cfg: cfg, groupFolders: groupFolders,
		runLogs: runLogs, Terminals: terminalStore, schedules: schedules,
		RetryWait: chainRunRetryWait, RetryLimit: chainRunRetryLimit, ResumeWindow: chainRunResumeWindow,
		ShutdownGrace: chainRunShutdownGrace, RefreshLeeway: chainRunRefreshLeeway,
		Shutdown:      MachinePowerOff(cfg),
		UsageInterval: 10 * time.Minute,
	}
}

// find requires Mu.
func (r *ChainRunner) find(id string) *ChainRun {
	for _, run := range r.Runs {
		if run.Id == id {
			return run
		}
	}
	return nil
}

// holder finds the run that reserves a flow node locally. Requires Mu.
func (r *ChainRunner) holder(handle, flowNodeID string) *ChainRun {
	for _, run := range r.Runs {
		if run.State != ChainRunStateEnded && run.State != ChainRunStateQueued && !run.forking &&
			run.Handle == handle && run.FlowNodeID == flowNodeID {
			return run
		}
	}
	return nil
}

// Play starts an independent run.
func (r *ChainRunner) Play(id access.Identity, handle, flowNodeID, name string, afterPredecessor ...bool) (*runstate.HarnessChainRunDto, error) {
	return r.PlayRequest(id, runstate.PlayChainRunRequestDto{
		Handle: handle, FlowNodeID: flowNodeID, Name: name,
		AfterPredecessor: len(afterPredecessor) > 0 && afterPredecessor[0],
	})
}

// PlayRequest starts a run and captures the input when a predecessor activates an exclusive gateway.
func (r *ChainRunner) PlayRequest(id access.Identity, req runstate.PlayChainRunRequestDto) (*runstate.HarnessChainRunDto, error) {
	return r.playRequest(id, req, playHow{})
}

func (r *ChainRunner) playRequest(id access.Identity, req runstate.PlayChainRunRequestDto, how playHow) (*runstate.HarnessChainRunDto, error) {
	resumed := how.suspended
	handle, flowNodeID := strings.TrimSpace(req.Handle), strings.TrimSpace(req.FlowNodeID)
	if handle == "" {
		return nil, &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: "no board named"}
	}
	board, err := r.read(handle)
	if err != nil {
		return nil, err
	}
	var boardAddress string
	if board.Board != nil && board.Board.ID != "" {
		boardAddress, handle = handle, board.Board.ID
	}
	flowNode := board.FlowNode(flowNodeID)
	if flowNode == nil {
		return nil, &httpkit.HTTPError{Status: http.StatusNotFound, Msg: "no such flow node on this board: " + flowNodeID}
	}
	predecessorID := strings.TrimSpace(req.PredecessorID)
	arriving := req.AfterPredecessor || predecessorID != ""
	if err := r.checkLaunch(board, flowNode, how, req.ContainerProfile, arriving); err != nil {
		return nil, err
	}
	expectedProfile := flowNode.ContainerProfile
	remote := !flowNode.Settings.MatchesRunner(r.cfg.CurrentRunnerID())
	var input *json.RawMessage
	state := ChainRunStatePlaying
	if resumed != nil {
		// After a worker restart the board and conversation survive the run registry.
		// Never reclaim a different task or start a successor on a stale answer.
		resumed.status = pkgBoards.FlowNodeStatusInterrupted
		if !flowNode.CanResumeTask(resumed.status, resumed.message.ConversationID) {
			return nil, errors.New("The task or its conversation has changed. Open the task to continue.")
		}
	} else if arriving && flowNode.Type == pkgBoards.FlowNodeTypeExclusiveGateway {
		output, err := exclusiveArrivalInput(board, flowNodeID, predecessorID)
		if err != nil {
			return nil, err
		}
		input = &output
		state = ChainRunStateQueued
	} else if !remote && how.call == nil {
		// An explicit play can take back a flow node an earlier run died holding.
		board, err = r.reclaim(handle, board, flowNodeID)
		if err != nil {
			return nil, err
		}
		flowNode = board.FlowNode(flowNodeID)
		if flowNode == nil {
			return nil, &httpkit.HTTPError{Status: http.StatusNotFound, Msg: "no such flow node on this board: " + flowNodeID}
		}
	}

	r.Mu.Lock()
	if r.closing {
		r.Mu.Unlock()
		return nil, errors.New("the runner is shutting down")
	}
	if held := r.holder(handle, flowNode.ID); held != nil && input == nil {
		resuming := held.State == ChainRunStateSuspended && flowNode.CanResumeTask(pkgBoards.FlowNodeStatusInterrupted, held.Chat)
		r.Mu.Unlock()
		if resuming && resumed == nil {
			return r.ResumeNow(id, held.Id)
		}
		return nil, &httpkit.HTTPError{
			Status: http.StatusConflict,
			Msg:    "“" + held.Name + "” is already playing this flow node",
		}
	}
	run := &ChainRun{
		Id:               "run-" + idgen.NowMillisStr() + "-" + idgen.RandID()[:4],
		Name:             chainRunName(req.Name),
		Handle:           handle,
		boardAddress:     boardAddress,
		Owner:            id,
		RootFlowNodeID:   flowNode.ID,
		afterPredecessor: arriving,
		expectedProfile:  expectedProfile,
		input:            input,
		FlowNodeID:       flowNode.ID,
		Chat:             flowNode.ChatForPlay(),
		State:            state,
		startedAt:        time.Now(),
	}
	if resumed != nil {
		run.Chat = resumed.message.ConversationID
	}
	if how.call != nil {
		run.called = how.call.chain
		run.Name = chainRunName(req.Name + " / " + startTitle(board, flowNodeID))
	}
	execution := r.startLocked(run, board, how)
	dto := snapshotOf(run)
	r.Mu.Unlock()
	r.launch(run, execution, dto)
	return dto, nil
}

// A direct launch checks the request before returning. A delegated launch
// checks it after registering the run so the origin can inspect and stop it.
func (r *ChainRunner) checkLaunch(board *pkgBoards.BoardContent, flowNode *pkgBoards.FlowNode, how playHow, profile string, arriving bool) error {
	if how.call != nil {
		if !flowNode.IsStartEvent() || (board.Board != nil && board.Board.Archived) {
			return errors.New("choose a start event on an active board")
		}
		if flowNode.Run != "" {
			return errors.New("the start event is already running")
		}
	}
	if how.kiaoReady {
		if !board.KiaoReadyOn(flowNode, r.cfg.CurrentRunnerID()) {
			return errSkipKiaoReady
		}
		if flowNode.Run != "" && !r.runLogs.hasRun(flowNode.Run) {
			return errors.New("another worker holds this Kiao Ready event")
		}
	}
	if profile != "" && profile != flowNode.ContainerProfile {
		return &httpkit.HTTPError{Status: http.StatusConflict, Msg: "the saved script profile differs from the requested profile"}
	}
	remote := !flowNode.Settings.MatchesRunner(r.cfg.CurrentRunnerID())
	if d := how.delegation; d != nil {
		if remote || flowNode.Settings.Runner != d.Runner || r.cfg.CurrentRunnerID() != d.Runner {
			return errors.New("The runner assignment changed before the delegated launch.")
		}
		return r.checkPlayback(board, *flowNode, arriving, "")
	} else if how.suspended != nil {
		return r.checkPlayback(board, *flowNode, arriving, flowNode.ResumeChat())
	} else if err := r.Playable(board, *flowNode, arriving); err != nil {
		return err
	}
	if !remote && !flowNode.Repeatable && how.suspended == nil && flowNode.Status == pkgBoards.FlowNodeStatusInterrupted {
		if err := r.checkPendingForm(flowNode.Chat); err != nil {
			return err
		}
	}
	return nil
}

func (r *ChainRunner) launch(run *ChainRun, execution *runExecution, dto *runstate.HarnessChainRunDto) {
	pkgBoards.LogChainRun.Info("run started",
		"user", run.Owner.User, "run", run.Id, "name", run.Name, "board", run.Handle, "flowNode", dto.FlowNodeID, "chat", dto.Chat)
	r.runLogs.Create(run.Id, run.Name, dto.Handle, dto.FlowNodeID, run.Owner.User, run.startedAt)
	r.announce(nil)
	go r.loop(run, execution)
}

func exclusiveArrivalInput(board *pkgBoards.BoardContent, gatewayID, predecessorID string) (json.RawMessage, error) {
	if predecessorID == "" {
		return board.Input(gatewayID), nil
	}
	for _, predecessor := range board.PredecessorsOf(gatewayID) {
		if predecessor.ID == predecessorID && predecessor.Completed() {
			return predecessor.Output, nil
		}
	}
	return nil, &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: "the exclusive gateway needs a completed predecessor with a link to it"}
}

// Playable applies flow node, connection, deployment and agent rules before a run starts.
func (r *ChainRunner) Playable(board *pkgBoards.BoardContent, flowNode pkgBoards.FlowNode, afterPredecessor bool) error {
	if err := r.checkPlayback(board, flowNode, afterPredecessor, ""); err != nil {
		return err
	}
	if err := checkAIPlayContext(board, &flowNode); err != nil {
		return &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: err.Error()}
	}
	return nil
}

// A message in the task's conversation needs the same playback checks but supplies its own prompt.
func (r *ChainRunner) checkPlayback(board *pkgBoards.BoardContent, flowNode pkgBoards.FlowNode, afterPredecessor bool, resumeChat string) error {
	if err := board.ConnectionError(flowNode.ID); err != nil {
		return &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: err.Error()}
	}
	if !flowNode.Runnable() {
		return &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: playRefusal(flowNode)}
	}
	if flowNode.Type == pkgBoards.FlowNodeTypeSystemScript && afterPredecessor && scriptNeedsManualPlay(flowNode) {
		return &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: "this script needs a manual restart from its card"}
	}
	if flowNode.Type == pkgBoards.FlowNodeTypeLimiter && len(board.SuccessorsOf(flowNode)) != len(flowNode.OnSuccess.FlowNodes) {
		return &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: "this limiter links to an unavailable successor"}
	}
	// Name the pending predecessors when refusing to start a parallel gateway.
	if flowNode.IsParallelGateway() {
		if waiting := board.PendingParallelGatewayInputs(flowNode, afterPredecessor); len(waiting) > 0 {
			return &httpkit.HTTPError{Status: http.StatusBadRequest,
				Msg: "this parallel gateway waits for " + strings.Join(waiting, ", ")}
		}
	}
	// On an AI flow node the prompt is what the flow node says — its title, its description or its
	// success criteria — so one saying none of them has nothing to send. Writing one of them is
	// what offers the flow node a turn.
	if !flowNode.HasWork() {
		return &httpkit.HTTPError{
			Status: http.StatusBadRequest,
			Msg:    "this flow node has no title, description or success criteria, so there is nothing to send",
		}
	}
	if !flowNode.Settings.MatchesRunner(r.cfg.CurrentRunnerID()) && r.Relay != nil {
		// Only the selected worker can validate its deployment and agent.
		return nil
	}
	if flowNode.IsAI() && !r.cfg.AllowsPermissionMode(flowNode.Settings.Permission) {
		return &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: turnevents.BypassDisabledMessage}
	}
	if refusal := r.RunnerRefusal(flowNode); refusal != "" {
		return &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: refusal}
	}
	// And the same question asked of the agent the flow node names rather than of the deployment. The
	// boards are one list shared by every machine, so a flow node may perfectly well name an agent this
	// host does not offer, or a mode that agent does not have. Both are refused here, at the click,
	// where the message can name the flow node's own words.
	flowNode.Chat = resumeChat
	if resumeChat == "" {
		flowNode.Chat = flowNode.ChatForPlay()
	}
	if refusal := r.AgentRefusal(flowNode); refusal != "" {
		return &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: refusal}
	}
	return nil
}

func checkAIPlayContext(board *pkgBoards.BoardContent, node *pkgBoards.FlowNode) error {
	if !node.IsAI() || (!node.Repeatable && node.Status == pkgBoards.FlowNodeStatusInterrupted && node.Chat != "") {
		return nil
	}
	_, err := previewAITaskReferences(*node, board.NodeContext(node))
	return err
}

// startLocked creates one execution and registers its shared state under Mu.
// A previous execution must have closed Done before the run can be activated again.
func (r *ChainRunner) startLocked(run *ChainRun, board *pkgBoards.BoardContent, how playHow) *runExecution {
	ctx, cancel := context.WithCancel(context.Background())
	run.cancel = cancel
	run.Done = make(chan struct{})
	run.freshWake()
	run.endedAt = time.Time{}
	run.ending = ""
	run.failedTask = false
	run.gone = false
	run.forking = false
	run.runnerID, run.remoteRunID = r.cfg.CurrentRunnerID(), ""
	required := ""
	if board != nil {
		if node := board.FlowNode(run.FlowNodeID); node != nil && node.Settings.Runner != "" {
			if run.received == nil {
				run.runnerID = node.Settings.Runner
			}
			required = node.Settings.Runner
		}
		run.chain = pkgBoards.ChainFrom(board, run.trail, run.FlowNodeID)
	}
	markChain(run)
	if r.find(run.Id) == nil {
		r.Runs = append(r.Runs, run)
	}
	r.evictLocked()
	return &runExecution{
		ctx: ctx, done: run.Done,
		first: chainStep{flowNodeID: run.FlowNodeID, requiredRunner: required, chat: run.Chat, how: how, input: run.input},
	}
}

// Use the supplied name, or the start time when it is empty.
func chainRunName(name string) string {
	if trimmed := strings.TrimSpace(name); trimmed != "" {
		return trimmed
	}
	return "Started " + time.Now().Format("2 Jan 15:04")
}

// evictLocked removes the oldest excess ended runs. Live runs are always retained.
func (r *ChainRunner) evictLocked() {
	ended := 0
	for _, run := range r.Runs {
		if run.State == ChainRunStateEnded {
			ended++
		}
	}
	for ended > chainRunsKept {
		for i, run := range r.Runs {
			if run.State == ChainRunStateEnded {
				r.Runs = append(r.Runs[:i], r.Runs[i+1:]...)
				ended--
				break
			}
		}
	}
}

// playRefusal describes the missing requirement of this flow node type.
func playRefusal(flowNode pkgBoards.FlowNode) string {
	switch flowNode.Type {
	case pkgBoards.FlowNodeTypeCall:
		return "choose a start event and a value to pass in the Call task"
	case pkgBoards.FlowNodeTypeKiaoReady:
		return "Kiao Ready is disabled"
	case pkgBoards.FlowNodeTypeScheduler:
		return "choose a duration, date and time or recurring schedule"
	case pkgBoards.FlowNodeTypeHarnessUsage:
		return "Harness usage needs a harness, a limit, >= or <=, and a percentage between 0 and 100"
	case pkgBoards.FlowNodeTypeSystemScript:
		return "this script needs source code and a positive timeout"
	case pkgBoards.FlowNodeTypeAI:
		return "this flow node names no agent, effort, permission mode and folder, so nothing can play it"
	case pkgBoards.FlowNodeTypeParallelGateway:
		return "this parallel gateway needs all incoming branches to finish"
	case pkgBoards.FlowNodeTypeLimiter:
		return "this limiter needs a Passes left successor"
	}
	return "this flow node is one somebody does themselves, so nothing here plays it"
}

// Stop lets the current turn finish and prevents successors. It wakes waits and cancels scripts.
// A suspended run ends synchronously because its loop has already suspended.
func (r *ChainRunner) Stop(runID string) error {
	r.Mu.Lock()
	run := r.find(strings.TrimSpace(runID))
	if run == nil {
		r.Mu.Unlock()
		return &httpkit.HTTPError{Status: http.StatusNotFound, Msg: "no such chain run: " + runID}
	}
	if run.State == ChainRunStateEnded {
		// Declining a chat retry leaves the failure and its log intact.
		offered := run.failedTask
		run.discardTask()
		r.Mu.Unlock()
		if offered {
			r.announce(nil)
		}
		return nil
	}
	if run.stopping && run.ended {
		r.Mu.Unlock()
		return nil
	}
	suspended := run.State == ChainRunStateSuspended && run.remoteRunID == ""
	queued := run.State == ChainRunStateQueued
	run.stopping, run.ended = true, true
	if !suspended && !queued {
		run.State = chainRunStateStopping
	}
	flowNodeID, chat := run.FlowNodeID, run.Chat
	r.Mu.Unlock()

	r.LogNote(run, flowNodeID, chat, "", "stop requested")
	if !suspended && !queued {
		r.LogState(run, flowNodeID, chat, chainRunStateStopping)
	}
	if suspended {
		// Nothing is running: the loop left when it suspended, so there is no goroutine to end.
		r.end(run, "")
		pkgBoards.LogChainRun.Info("suspended run ended", "run", run.Id)
		return nil
	}
	// Waits and scripts observe the wake signal. An agent turn is left to finish.
	run.wakeUp()
	pkgBoards.LogChainRun.Info("run stopping", "run", run.Id, "flowNode", flowNodeID)
	r.announce(nil)
	return nil
}

// Generic resume generates a continuation prompt. It must not silently consume
// a form, including when Play is the first request after a worker restart.
func (r *ChainRunner) checkPendingForm(chat string) error {
	if chat != "" && r.convs != nil {
		if meta, err := r.convs.Get(chat); err == nil && meta.PendingFormID != "" {
			return &httpkit.HTTPError{Status: http.StatusConflict, Msg: "Answer or dismiss the form in the task conversation before continuing."}
		}
	}
	return nil
}

// Resume waits for a separate chat turn before continuing the interrupted task.
func (r *ChainRunner) Resume(id access.Identity, runID string) (*runstate.HarnessChainRunDto, error) {
	return r.resume(id, runID, "", &suspendedTurn{awaitMessage: true})
}

// ResumeNow starts a continuation turn in the interrupted task's conversation.
func (r *ChainRunner) ResumeNow(id access.Identity, runID string) (*runstate.HarnessChainRunDto, error) {
	return r.resume(id, runID, "", &suspendedTurn{})
}

// ResumeWithPrompt uses this message as the interrupted or failed task's next turn.
func (r *ChainRunner) ResumeWithPrompt(id access.Identity, runID string, req turns.TurnRequest, refuse func(string)) error {
	resumed := &suspendedTurn{message: &req, refuse: refuse}
	if req.FormReplyTo != "" {
		r.Mu.Lock()
		run := r.find(runID)
		mismatch := run != nil && (run.Handle != req.Board || run.FlowNodeID != req.FlowNodeID)
		r.Mu.Unlock()
		if mismatch {
			return errors.New("The run has moved to another task.")
		}
		if run == nil {
			_, err := r.playRequest(id, runstate.PlayChainRunRequestDto{Handle: req.Board, FlowNodeID: req.FlowNodeID}, playHow{suspended: resumed})
			return err
		}
	}
	_, err := r.resume(id, runID, req.ConversationID, resumed)
	return err
}

func (r *ChainRunner) resume(id access.Identity, runID, conversationID string, resumed *suspendedTurn) (*runstate.HarnessChainRunDto, error) {
	runID = strings.TrimSpace(runID)
	withPrompt := resumed.message != nil && resumed.message.FormReplyTo == "" && conversationID != ""
	r.Mu.Lock()
	run := r.find(runID)
	if run != nil && run.remoteRunID != "" && run.State == ChainRunStateSuspended && resumed.message == nil && !resumed.awaitMessage {
		snapshot := snapshotOf(run)
		r.Mu.Unlock()
		return r.resumeDelegation(snapshot)
	}
	resumed.status = run.resumeStatus(withPrompt)
	if resumed.status == "" || (conversationID != "" && run.Chat != conversationID) {
		r.Mu.Unlock()
		return nil, &httpkit.HTTPError{Status: http.StatusConflict, Msg: "there is no matching chain run to resume"}
	}
	handle, at, chat := run.Handle, run.FlowNodeID, run.Chat
	previous := run.Done
	r.Mu.Unlock()
	waitForExecution(previous)
	board, err := r.read(handle)
	if err != nil {
		return nil, err
	}
	flowNode := board.FlowNode(at)
	if flowNode == nil {
		return nil, &httpkit.HTTPError{Status: http.StatusNotFound, Msg: "the task is no longer on the board"}
	}
	if err := r.checkPlayback(board, *flowNode, false, flowNode.ResumeChat()); err != nil {
		return nil, err
	}
	if !flowNode.CanResumeTask(resumed.status, chat) {
		return nil, &httpkit.HTTPError{Status: http.StatusConflict, Msg: "the task or its conversation has changed"}
	}
	if resumed.message == nil {
		if err := r.checkPendingForm(chat); err != nil {
			return nil, err
		}
	}
	if resumed.awaitMessage && r.Hub != nil {
		resumed.previousTurn = r.Hub.RunningTurn(chat)
	}
	r.Mu.Lock()
	if r.find(runID) != run || run.resumeStatus(withPrompt) != resumed.status || run.FlowNodeID != at || run.Chat != chat ||
		run.Done != previous {
		r.Mu.Unlock()
		return nil, &httpkit.HTTPError{Status: http.StatusConflict, Msg: "the chain run has changed"}
	}
	if held := r.holder(handle, at); held != nil && held != run {
		r.Mu.Unlock()
		return nil, &httpkit.HTTPError{Status: http.StatusConflict, Msg: "“" + held.Name + "” is already playing this flow node"}
	}
	run.stopping, run.ended = false, false
	run.State = ChainRunStatePlaying
	run.Owner = id
	execution := r.startLocked(run, board, playHow{suspended: resumed})
	dto := snapshotOf(run)
	r.Mu.Unlock()

	pkgBoards.LogChainRun.Info("run resumed", "user", id.User, "run", run.Id, "flowNode", at, "chat", chat)
	r.runLogs.Resumed(run.Id, at, chat)
	r.announce(nil)
	go r.loop(run, execution)
	return dto, nil
}

// Restart reactivates an ended run from its root flow node, keeping its name and registry position.
func (r *ChainRunner) Restart(id access.Identity, runID string) (*runstate.HarnessChainRunDto, error) {
	r.Mu.Lock()
	run := r.find(strings.TrimSpace(runID))
	if run == nil {
		r.Mu.Unlock()
		return nil, &httpkit.HTTPError{Status: http.StatusNotFound, Msg: "no such chain run: " + runID}
	}
	if run.received != nil {
		r.Mu.Unlock()
		return nil, &httpkit.HTTPError{Status: http.StatusConflict, Msg: "Restart the chain on the worker that launched it."}
	}
	if run.State != ChainRunStateEnded {
		r.Mu.Unlock()
		return nil, &httpkit.HTTPError{Status: http.StatusConflict, Msg: "“" + run.Name + "” is still playing"}
	}
	handle, rootFlowNode := run.Handle, run.RootFlowNodeID
	previous := run.Done
	r.Mu.Unlock()
	waitForExecution(previous)

	board, err := r.read(handle)
	if err != nil {
		return nil, err
	}
	flowNode := board.FlowNode(rootFlowNode)
	if flowNode == nil {
		return nil, &httpkit.HTTPError{
			Status: http.StatusNotFound,
			Msg:    "the flow node this chain run started on is no longer on the board",
		}
	}
	if err := r.Playable(board, *flowNode, false); err != nil {
		return nil, err
	}
	// Taken back first where the run holding it is gone, as a play takes it: a restart is a play
	// under a name the list already holds.
	if flowNode.Settings.MatchesRunner(r.cfg.CurrentRunnerID()) {
		board, err = r.reclaim(handle, board, flowNode.ID)
	}
	if err != nil {
		return nil, err
	}
	flowNode = board.FlowNode(flowNode.ID)
	if flowNode == nil {
		return nil, &httpkit.HTTPError{
			Status: http.StatusNotFound,
			Msg:    "the flow node this chain run started on is no longer on the board",
		}
	}

	r.Mu.Lock()
	if r.find(strings.TrimSpace(runID)) != run || run.State != ChainRunStateEnded || run.Done != previous {
		r.Mu.Unlock()
		return nil, &httpkit.HTTPError{Status: http.StatusConflict, Msg: "the ended chain run has changed"}
	}
	if held := r.holder(handle, flowNode.ID); held != nil {
		r.Mu.Unlock()
		return nil, &httpkit.HTTPError{
			Status: http.StatusConflict,
			Msg:    "“" + held.Name + "” is already playing this flow node",
		}
	}
	run.Owner = id
	run.FlowNodeID, run.Chat = flowNode.ID, flowNode.ChatForPlay()
	run.afterPredecessor = false
	run.expectedProfile = flowNode.ContainerProfile
	run.discardTask()
	run.trail = nil
	run.State = ChainRunStatePlaying
	startedAt := time.Now()
	run.startedAt = startedAt
	run.retryAt = time.Time{}
	run.documentAt = time.Time{}
	run.stopping, run.ended = false, false
	execution := r.startLocked(run, board, playHow{})
	dto := snapshotOf(run)
	r.Mu.Unlock()

	pkgBoards.LogChainRun.Info("run restarted",
		"user", id.User, "run", run.Id, "name", run.Name, "board", handle, "flowNode", flowNode.ID)
	r.runLogs.Restarted(run.Id, flowNode.ID, startedAt)
	r.announce(nil)
	go r.loop(run, execution)
	return dto, nil
}

// Completion includes final board writes, log entries and notifications.
func waitForExecution(done <-chan struct{}) {
	if done != nil {
		<-done
	}
}

// Forget removes an ended run from the registry while retaining its log.
func (r *ChainRunner) Forget(runID string) error {
	r.Mu.Lock()
	run := r.find(strings.TrimSpace(runID))
	if run == nil {
		r.Mu.Unlock()
		return nil
	}
	if run.State != ChainRunStateEnded {
		r.Mu.Unlock()
		return &httpkit.HTTPError{Status: http.StatusConflict, Msg: "“" + run.Name + "” is still playing"}
	}
	run.gone = true
	flowNodeID, chat := run.FlowNodeID, run.Chat
	for i, held := range r.Runs {
		if held == run {
			r.Runs = append(r.Runs[:i], r.Runs[i+1:]...)
			break
		}
	}
	r.Mu.Unlock()
	// The row goes; the log stays, which is what it is for — a forgotten run is still one worth
	// diagnosing.
	r.LogNote(run, flowNodeID, chat, "", "run forgotten")
	r.announce(nil)
	return nil
}

// abandon cancels execution and waits for its loop to leave. kill also stops its turn.
func (r *ChainRunner) abandon(run *ChainRun, kill bool) {
	r.Mu.Lock()
	run.gone = true
	cancel, done, chat, owner := run.cancel, run.Done, run.Chat, run.Owner
	local := run.remoteRunID == ""
	flowNodeID := run.FlowNodeID
	r.Mu.Unlock()
	r.LogNote(run, flowNodeID, chat, "", "run abandoned")
	if cancel != nil {
		cancel()
	}
	if kill && chat != "" && r.Hub != nil && local {
		r.Hub.StopTurn(chat, owner.User)
	}
	if done != nil {
		<-done
	}
}

// turnStopped interrupts chain progression when the chat stops its turn.
// The loop preserves the flow node and conversation for Resume unless Stop was also requested.
func (r *ChainRunner) turnStopped(conversationID string) {
	r.Mu.Lock()
	type stoppedHit struct {
		run            *ChainRun
		flowNodeID, ch string
	}
	var hit []stoppedHit
	for _, run := range r.Runs {
		if run.remoteRunID == "" && run.Chat == conversationID && run.State != ChainRunStateSuspended && run.State != ChainRunStateEnded {
			run.stopping = true
			hit = append(hit, stoppedHit{run: run, flowNodeID: run.FlowNodeID, ch: run.Chat})
		}
	}
	r.Mu.Unlock()
	// The turn is already ending — that is what a stop is — so this is only about a run that was
	// waiting to try again rather than running anything.
	for _, h := range hit {
		r.LogNote(h.run, h.flowNodeID, h.ch, "", "the turn was stopped from outside the run")
		h.run.wakeUp()
	}
}

// ConversationGone abandons runs whose conversation was deleted, including suspended ones.
func (r *ChainRunner) ConversationGone(conversationID string) {
	r.Mu.Lock()
	var hit []*ChainRun
	dismissed := false
	for _, run := range r.Runs {
		if run.remoteRunID != "" || run.Chat != conversationID {
			continue
		}
		if run.State != ChainRunStateEnded {
			hit = append(hit, run)
		} else if run.failedTask {
			run.discardTask()
			dismissed = true
		}
	}
	r.Mu.Unlock()
	if dismissed {
		r.announce(nil)
	}
	for _, run := range hit {
		pkgBoards.LogChainRun.Info("run ended: its conversation was deleted",
			"run", run.Id, "conversation", conversationID)
		r.abandon(run, false)
		r.say(run, runstate.NoticeWarning,
			"The conversation “"+run.Name+"” was playing in was deleted, so the play stopped.")
		r.end(run, "")
	}
}

var ErrNoChainRunner = errors.New("this service runs no chain runner")
