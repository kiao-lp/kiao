package turns

import (
	"context"
	"encoding/json"
	"fmt"
	"kiao/worker/internal/core/access"
	idgen "kiao/worker/internal/core/ids"
	"kiao/worker/internal/hybridflow-runner/boards"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	"kiao/worker/internal/hybridflow-runner/conversations"
	turntrace "kiao/worker/internal/hybridflow-runner/conversations/trace"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	harnessfaults "kiao/worker/internal/hybridflow-runner/harnesses/faults"
	briefing "kiao/worker/internal/hybridflow-runner/harnesses/prompt"
	"kiao/worker/internal/hybridflow-runner/harnesses/protocol"
	turnevents "kiao/worker/internal/hybridflow-runner/turns/events"
	"sort"
	"strings"
	"sync"
	"time"
)

// Engine owns the turns behind /ws/hybridflow-runner, using HarnessDriver for harness operations.
// The harness and folder are bound to the conversation, never chosen by a prompt.
//
// A socket multiplexes subscriptions; turns and pending asks outlive disconnected sockets.
// Protocol changes must update /agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/socket-frames.md and ClaudeClientMessage / ClaudeServerMessage
// in reference/kiao-worker/src/harness-types.ts, and bump HarnessProtocolVersion.
type Engine struct {
	ConversationTasks func(context.Context, string) ([]boards.TaskReference, error)

	*turnevents.Subscriptions
	cfg *runnerconfig.Config

	// store is fixed at construction; nil is supported in tests and refuses prompts.
	store *conversations.ConversationStore

	// harnesses holds the deployment's harnesses and defaults; tests can substitute drivers.
	Harnesses *harnessapi.HarnessRegistry

	// mu guards jobs, subs and conns together. Lock order: h.mu → job.mu.
	// The emit path releases job.mu before taking h.mu to fan out.
	Mu   *sync.Mutex
	Jobs map[string]*Turn // conversationId → its running turn, or the last one until swept
	// Reject reservations once shutdown starts, including requests already validating.
	shuttingDown bool

	JobTTL time.Duration
	// autoAllowDelay is configurable here so tests need not wait ten seconds.
	AutoAllowDelay time.Duration
	StallTimeout   time.Duration // zero selects the shared quiet-turn timeout
	MaxTurns       int
	janitorStop    chan struct{}
	stopOnce       sync.Once

	// turnTokens authenticates callbacks from bundled MCP servers; bundledNames identifies them.
	TurnTokens   *access.TurnTokenRegistry
	BundledNames map[string]bool

	// registry is queried at each spawn so toolbox installs reach the next turn. Nil means no servers.
	Registry harnessapi.MCPRegistry

	// attachments resolves uploaded ids to host files. Nil refuses prompts with attachments.
	Attachments *conversations.AttachmentStore

	// chainRunner supplies hello's run snapshots and receives chat stops. May be nil.
	ChainRunner RunObserver
}

// Retain settled turns to close the gap between a REST read and a socket subscribe.
const defaultJobTTL = 30 * time.Minute

// Fallback for hand-built configs; Config.Validate requires a positive cap.
const defaultMaxTurns = 4

const janitorInterval = 5 * time.Minute

// Bump whenever a frame's shape changes; clients with a different version must reload.
const HarnessProtocolVersion = 31

func NewEngine(cfg *runnerconfig.Config, store *conversations.ConversationStore, registry *harnessapi.HarnessRegistry) *Engine {
	maxTurns := cfg.MaxTurns
	if maxTurns < 1 {
		// Zero means unset, not "refuse every turn".
		maxTurns = defaultMaxTurns
	}
	mu := &sync.Mutex{}
	h := &Engine{
		Mu: mu, Subscriptions: turnevents.NewSubscriptions(mu),
		cfg:            cfg,
		store:          store,
		Harnesses:      registry,
		Jobs:           map[string]*Turn{},
		JobTTL:         defaultJobTTL,
		AutoAllowDelay: manualLiveDelay(cfg),
		MaxTurns:       maxTurns,
		TurnTokens:     access.NewTurnTokenRegistry(),
		janitorStop:    make(chan struct{}),
	}
	go h.janitor(janitorInterval)
	return h
}

// Turn retains execution state; subscriptions belong to the engine and outlive individual turns.
type Turn struct {
	InstallationID   string
	profileID        string
	execution        *turntrace.HarnessTurnExecution
	queue            []harnessapi.HarnessQueuedMessage
	stopRequested    bool
	ConversationID   string
	TurnID           string
	Owner            string
	Folder           string // conversation folder relative to the DCMS root
	workingDirectory string // absolute path passed to the harness
	PromptText       string // the user's prompt verbatim, for `sync` and the transcript record
	Model            string
	effort           string
	PermissionMode   string
	thinking         bool
	// harnessName comes from the conversation, never the request.
	HarnessName string
	// resumed records whether the turn was spawned with --resume.
	Resumed   bool
	StartedAt time.Time
	// These are the actual composed prompt, system briefing and standing orders sent to the model;
	// file them beside the user's verbatim prompt for transcript auditing.
	composedPrompt string
	systemPrompt   string
	instructions   string
	// Play context from the runner, recorded with both prompt and reply; empty for chat turns.
	playedBy     string
	agentRef     string
	agentVersion boards.AgentReleaseVersion
	RunID        string
	FlowNodeID   string
	Board        string

	// mcpToken is minted before spawn and revoked by finishTurn on every settlement path.
	mcpToken      string
	browser       *browserShare
	stopContainer context.CancelFunc

	// emitMu serialises the superseded check and fan-out so stopped is the final frame.
	// Checking under mu alone allows a frame to pass the check and arrive after stopped.
	// Lock order: emitMu → mu or Engine.mu; never acquire emitMu while holding either.
	emitMu sync.Mutex

	// settled closes after the transcript write so in-process waiters can immediately read the reply.
	Settled    chan struct{}
	settleOnce sync.Once

	Mu sync.Mutex
	// trace closes when the driver's stream ends, not in finishTurn: after a stop,
	// driver goroutines may still write stderr and protocol frames. Nil if no trace was opened.
	trace *turntrace.TurnTrace
	// driver is published only after spawn succeeds. A stop before publication settles the job;
	// startTurn must then stop the newly spawned driver. processPending keeps the
	// reservation until Spawn fails or the driver's event stream has fully closed.
	Driver         harnessapi.HarnessDriver
	activity       harnessapi.Activity
	ProcessPending bool
	processDone    chan struct{}
	SessionID      string
	// forkPending is cleared when the harness announces the branched session id; guarded by mu.
	forkPending bool
	// For a resumed, uninterrupted turn, non-zero exit before any session announcement implies session loss.
	SawSession bool
	// messageUUID is the last harness message id, recorded as SessionAnchor for a later fork.
	messageUUID string
	// blocks preserves harness order for sync and the transcript.
	Blocks []harnessapi.TurnBlock
	// betweens holds user interruptions separately from reply blocks for sync replay;
	// subscribed tabs do not re-read the transcript until the turn ends.
	Betweens []string
	Pending  []*pendingPermission
	IsDone   bool
	// superseded suppresses client output while a stopped driver's stream is still draining.
	Superseded bool
	// interrupted distinguishes stop, deletion or spawn failure from a harness's own failure.
	interrupted bool
	// failureNotice holds the last harness failure event, not model speech. Guarded by mu;
	// written by the stream consumer and read by the runner after settled.
	FailureNotice string
	authRequired  bool
	// failure is the spawn failure message, also exposed to in-process callers.
	failure string
	// Terminal retains the harness verdict independently of the process exit code.
	Terminal string
	// usage is the harness's last cost report.
	Usage *harnessapi.TurnUsage
	// Zero means no reply block arrived.
	FirstBlockAt time.Time
	// askHistory retains asks as they leave pending: answered, withdrawn or cancelled at settlement.
	AskHistory []conversations.ConversationAsk
	ExitCode   int
	FinishedAt time.Time
}

// Hand-built test jobs may omit the settle signal.
func (job *Turn) markSettled() {
	if job.Settled == nil {
		return
	}
	job.settleOnce.Do(func() { close(job.Settled) })
}

// LastFailure returns the harness diagnostic independently of any assistant text.
func (job *Turn) LastFailure() string {
	job.Mu.Lock()
	defer job.Mu.Unlock()
	return job.FailureNotice
}

func (job *Turn) Outcome() (interrupted bool, failure string) {
	job.Mu.Lock()
	defer job.Mu.Unlock()
	return job.interrupted, job.failure
}

// ProcessDone closes when this turn releases its execution slot. Settled can
// close earlier, while the driver is still cleaning up.
func (job *Turn) ProcessDone() <-chan struct{} { return job.processDone }

func (job *Turn) ProfileExecution() *turntrace.HarnessTurnExecution { return job.execution }

// InterruptedProcessDone is set while an interrupted driver still owns its process slot.
func (job *Turn) InterruptedProcessDone() <-chan struct{} {
	job.Mu.Lock()
	defer job.Mu.Unlock()
	if job.interrupted && job.ProcessPending {
		return job.processDone
	}
	return nil
}

// The driver may be nil while spawn has not yet published it.
func (job *Turn) Harness() harnessapi.HarnessDriver {
	job.Mu.Lock()
	defer job.Mu.Unlock()
	return job.Driver
}

type Command struct {
	Type           string `json:"type"`
	BrowserShareID string `json:"browserShareId"`
	TurnID         string `json:"turnId"`
	Result         string `json:"result"`
	Error          string `json:"error"`

	// ConversationID and ConversationIDs are accepted as a union; singular ids are normally
	// used for turn actions, lists for subscribe/unsubscribe.
	ConversationID  string   `json:"conversationId"`
	ConversationIDs []string `json:"conversationIds"`

	Prompt string `json:"prompt"`
	// Text carries a between into an existing turn; Prompt starts a new turn.
	Text   string `json:"text"`
	Model  string `json:"model"`
	Effort string `json:"effort"`
	// nil keeps the conversation setting; false disables extended thinking via CLAUDE_CODE_DISABLE_THINKING.
	Thinking *bool `json:"thinking"`
	// Empty PermissionMode keeps the conversation's setting.
	PermissionMode string `json:"permissionMode"`
	// ResponseTokenLimit is a decimal string so the client can send the exact budget.
	ResponseTokenLimit string `json:"responseTokenLimit"`
	// Attachments are ordered ids from POST /hybridflow-runner/attachments, never client-supplied
	// host paths: clients must not choose arbitrary files for a turn to read.
	Attachments []string `json:"attachments"`
	ResumeRunID string   `json:"resumeRunId"`

	RequestID string          `json:"requestId"`
	Status    string          `json:"status"`
	Value     json.RawMessage `json:"value"`
	Behavior  string          `json:"behavior"`
	Message   string          `json:"message"`
}

func (msg Command) conversationIDs() []string {
	seen := map[string]struct{}{}
	ids := []string{}
	for _, id := range append([]string{msg.ConversationID}, msg.ConversationIDs...) {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		if _, already := seen[id]; already {
			continue
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}
	return ids
}

// helloFrame describes the socket, with no conversationId.
func (h *Engine) HelloFrame(c *turnevents.Client) map[string]any {
	h.Mu.Lock()
	running := []string{}
	for conversationID, job := range h.Jobs {
		job.Mu.Lock()
		live := !job.IsDone
		job.Mu.Unlock()
		if live {
			running = append(running, conversationID)
		}
	}
	h.Mu.Unlock()
	sort.Strings(running)
	_, browserSharing := h.cfg.BrowserMCP()

	frame := map[string]any{
		"type":                 "hello",
		"protocolVersion":      HarnessProtocolVersion,
		"browserSharing":       browserSharing,
		"socketId":             c.Id,
		"runningConversations": running,
		"maxConcurrentTurns":   h.MaxTurns,
		// Default harness first; capabilities are fetched separately from /hybridflow-runner/options.
		"harnesses": h.Harnesses.Names(),
	}
	if h.ChainRunner != nil {
		frame["chainRuns"] = h.ChainRunner.RunSnapshots()
	}
	return frame
}

// handleSubscribe is additive and repeatable, answering each id with sync or not_running.
// It must not evict held turns: another subscriber may still need them.
func (h *Engine) HandleSubscribe(c *turnevents.Client, id access.Identity, msg Command) {
	ids := msg.conversationIDs()
	if len(ids) == 0 {
		return
	}
	harnessapi.LogClaudeWS.Info("subscribed", "user", id.User, "socket", c.Id, "conversations", len(ids))
	for _, conversationID := range ids {
		job := h.subscribe(c, conversationID)
		if job == nil {
			h.EmitTo(c, conversationID, map[string]any{"type": "not_running"})
			continue
		}
		h.EmitTo(c, conversationID, h.SyncFrame(job))
	}
}

// Unsubscribing does not stop turns.
func (h *Engine) HandleUnsubscribe(c *turnevents.Client, msg Command) {
	for _, conversationID := range msg.conversationIDs() {
		h.Unsubscribe(c, conversationID)
	}
}

// syncFrame replaces the client's current/last held turn state, including all blocks.
// Completed transcripts come from REST. Clone retained maps because emit stamps ids onto them.
func (h *Engine) SyncFrame(job *Turn) map[string]any {
	job.Mu.Lock()
	defer job.Mu.Unlock()

	blocks := make([]map[string]any, 0, len(job.Blocks))
	for _, block := range job.Blocks {
		blocks = append(blocks, harnessapi.WireBlock(block))
	}
	pending := make([]map[string]any, 0, len(job.Pending))
	for _, perm := range job.Pending {
		pending = append(pending, turnevents.CloneFrame(perm.Message))
	}

	frame := map[string]any{
		"type":               "sync",
		"turnId":             job.TurnID,
		"running":            !job.IsDone,
		"userText":           job.PromptText,
		"betweens":           append([]string{}, job.Betweens...),
		"queue":              append([]harnessapi.HarnessQueuedMessage{}, job.queue...),
		"blocks":             blocks,
		"permissionMode":     job.PermissionMode,
		"harness":            harnessapi.ResolvedHarness(job.HarnessName),
		"pendingPermissions": pending,
		"startedAt":          job.StartedAt.UnixMilli(),
	}
	if job.SessionID != "" {
		frame["sessionId"] = job.SessionID
	}
	if job.IsDone {
		frame["finishedAt"] = job.FinishedAt.UnixMilli()
		frame["exitCode"] = job.ExitCode
	}
	return frame
}

// handleBetween delivers into the current turn without changing its settings or starting another.
// Send before recording/echoing: unlike a new prompt, it must not claim delivery if Say fails.
// Unsendable messages are refused rather than queued; the sender can retry as a prompt.
func (h *Engine) HandleBetween(c *turnevents.Client, id access.Identity, msg Command) {
	conversationID := strings.TrimSpace(msg.ConversationID)
	if conversationID == "" {
		harnessapi.LogClaudeWS.Warn("between without a conversation id", "user", id.User, "socket", socketID(c))
		return
	}
	text := strings.TrimSpace(msg.Text)
	if text == "" {
		harnessapi.LogClaudeWS.Warn("empty between", "user", id.User, "socket", socketID(c),
			"conversation", conversationID)
		return
	}

	// Betweens use the prompt's inbound-frame cap and normaliseRecord truncation.

	refuse := func(code, message string) {
		harnessapi.LogClaudeWS.Warn("between refused",
			"user", id.User, "socket", socketID(c), "conversation", conversationID, "code", code)
		h.EmitFor(conversationID, "", turnevents.ErrorFrame(conversationID, code, message))
	}

	job := h.GetJob(conversationID)
	if job == nil {
		refuse(turnevents.ErrCodeNoRunningTurn, betweenNoTurnMessage)
		return
	}
	if !h.mayAct(conversationID, id) {
		harnessapi.LogClaudeWS.Warn("between refused: not the turn's owner",
			"user", id.User, "socket", socketID(c), "conversation", conversationID, "owner", job.Owner)
		h.EmitFor(conversationID, "", turnevents.ErrorFrame(conversationID, turnevents.ErrCodeNotPermitted,
			"This turn was started by another user."))
		return
	}
	// The driver rechecks liveness: the turn can settle after this snapshot.
	job.Mu.Lock()
	settled := job.IsDone
	driver := job.Driver
	job.Mu.Unlock()
	if settled || driver == nil {
		refuse(turnevents.ErrCodeNoRunningTurn, betweenNoTurnMessage)
		return
	}

	if err := driver.Say(text); err != nil {
		harnessapi.LogClaudeWS.Warn("between could not be said into the turn",
			"user", id.User, "conversation", conversationID, "turn", job.TurnID, "error", err)
		refuse(turnevents.ErrCodeNoRunningTurn, betweenNoTurnMessage)
		return
	}

	// Snapshot the reply position when filing the interruption in the transcript.
	job.Mu.Lock()
	job.activity.Signal()
	landed := len(job.Blocks)
	job.Mu.Unlock()
	after := landed

	// Record before announcing. If recording fails, only log: the harness already received the message,
	// so refusing it would falsely report non-delivery.
	if h.store != nil {
		if _, err := h.store.AppendAndUpdate(conversationID,
			conversations.ConversationRecord{Role: conversations.RoleUser, Text: text, TurnID: job.TurnID,
				Between: true, AfterBlocks: &after}, nil); err != nil {
			harnessapi.LogClaudeWS.Error("cannot record a between",
				"conversation", conversationID, "turn", job.TurnID, "error", err)
		}
	}

	job.Mu.Lock()
	job.Betweens = append(job.Betweens, text)
	job.Mu.Unlock()

	harnessapi.LogClaudeWS.Info("between sent",
		"user", id.User, "socket", socketID(c), "conversation", conversationID,
		"turn", job.TurnID, "chars", len(text))
	h.Emit(job, map[string]any{"type": "between", "text": text})
}

const betweenNoTurnMessage = "No turn is running in this conversation, so nothing was said into it. " +
	"Your message is back in the box — send it again and it starts a turn of its own."

// reserveTurn checks capacity and installs the job atomically so concurrent prompts cannot both spawn.
// Busy conversations are refused; replacing a turn would interrupt a durable prompt without consent.
// An empty code means success.
func (h *Engine) reserveTurn(job *Turn) (string, string) {
	h.Mu.Lock()
	defer h.Mu.Unlock()
	if h.shuttingDown {
		return turnevents.ErrCodeSpawnFailed, "The service is shutting down; no turn was started."
	}

	if existing := h.Jobs[job.ConversationID]; existing != nil {
		existing.Mu.Lock()
		running := !existing.IsDone || existing.ProcessPending
		existing.Mu.Unlock()
		if running {
			return turnevents.ErrCodeConversationBusy,
				"This conversation is already working on a message; wait for it, or stop it first."
		}
	}
	active := 0
	for _, other := range h.Jobs {
		other.Mu.Lock()
		done := other.IsDone && !other.ProcessPending
		other.Mu.Unlock()
		if !done {
			active++
		}
	}
	if active >= h.MaxTurns {
		return turnevents.ErrCodeTooManyTurns, fmt.Sprintf(
			"The worker has reached the concurrent turn limit (%d). Wait for a turn to finish.", h.MaxTurns)
	}
	h.Jobs[job.ConversationID] = job
	return "", ""
}

// finishTurn records and settles once, whether stop or harness exit wins.
// Reply blocks stay in memory until settlement.
// Write before done/stopped triggers a client REST read; announceSettled follows that frame.
// Keep the job until TTL eviction so a subscribe racing the REST read can still recover the outcome.
func (h *Engine) FinishTurn(job *Turn, exitCode int, interrupted bool) (conversations.ConversationMeta, bool) {
	job.Mu.Lock()
	// An immediate stop owns settlement even if the driver exits successfully
	// inside Stop. A deferred stop settles here through the driver's final event.
	if job.IsDone || (job.interrupted && !interrupted) {
		job.Mu.Unlock()
		return conversations.ConversationMeta{}, false
	}
	deferredStop := job.stopRequested
	interrupted = interrupted || deferredStop
	// Waiters wake only after the transcript write, on every return path.
	defer job.markSettled()
	defer func() {
		if h.ChainRunner != nil {
			if err := h.ChainRunner.ReportTurnUsage(job); err != nil {
				harnessapi.LogClaudeWS.Warn("the turn's usage could not be reported",
					"conversation", job.ConversationID, "turn", job.TurnID, "error", err)
			}
		}
	}()
	job.IsDone = true
	job.ExitCode = exitCode
	job.interrupted = interrupted
	job.FinishedAt = time.Now()
	// Stop countdowns and retain unanswered asks as cancelled for transcript replay.
	for _, perm := range job.Pending {
		if perm.timer != nil {
			perm.timer.Stop()
		}
		by := "end"
		if interrupted {
			by = "stop"
		}
		job.AskHistory = append(job.AskHistory, askFromPerm(perm, conversations.AskOutcomeCancelled, by))
	}
	job.Pending = nil
	// Abandon remaining background work so sync cannot replay it as still running.
	blocks := make([]conversations.ConversationBlock, 0, len(job.Blocks))
	for _, block := range job.Blocks {
		blocks = append(blocks, conversations.BlockToRecord(block))
	}
	sessionID := job.SessionID
	messageUUID := job.messageUUID
	mcpToken := job.mcpToken
	terminal := job.Terminal
	usage := job.Usage
	firstBlockAt := job.FirstBlockAt
	failure := job.failure
	failureNotice := job.FailureNotice
	asks := append([]conversations.ConversationAsk{}, job.AskHistory...)
	queue := append([]harnessapi.HarnessQueuedMessage{}, job.queue...)
	job.Mu.Unlock()

	if deferredStop && h.ChainRunner != nil {
		h.ChainRunner.OnTurnStopped(job.ConversationID)
	}

	// All settlement paths revoke here once, outside job.mu to avoid nesting registry locks.
	if job.stopContainer != nil {
		job.stopContainer()
	}
	h.TurnTokens.Revoke(mcpToken)
	job.browser.close()

	if h.store == nil {
		return conversations.ConversationMeta{}, false
	}
	// A refused resume must clear the session so the next turn starts fresh.
	resumeLost := terminal != harnessapi.TerminalResumePending && terminal != harnessapi.TerminalStalled && job.resumeFailed(exitCode, interrupted)
	// A turn that died on its approval channel leaves a session no later turn may resume.
	channelClosed := terminal == harnessapi.TerminalPermissionChannelClosed

	// Only a CLI notice can explain a failed exit. Keep ordinary progress in the reply.
	endReason := protocol.OrDefault(failure, failureNotice)
	if endReason == "" && exitCode != 0 && !interrupted {
		tail := conversations.ConversationRecord{Blocks: blocks}.BlockTail()
		if harnessfaults.NoticeFault(tail, "") != nil {
			endReason = tail
		} else {
			label := protocol.OrDefault(h.Harnesses.Label(job.HarnessName), "The agent")
			endReason = fmt.Sprintf("%s stopped before finishing the turn. Send your message again. "+
				"If the problem persists, use Conversation details to find the turn trace.\n\nTurn ID %s (exit code %d)",
				label, job.TurnID, exitCode)
		}
	}
	var storedUsage *conversations.ConversationUsage
	if usage != nil {
		storedUsage = &conversations.ConversationUsage{
			InputTokens: usage.InputTokens, OutputTokens: usage.OutputTokens,
			CacheReadTokens: usage.CacheReadTokens, CacheWriteTokens: usage.CacheWriteTokens,
			ReasoningTokens: usage.ReasoningTokens,
			TotalCostUSD:    usage.TotalCostUSD, Scope: usage.Scope,
		}
	}
	finishedAt := job.FinishedAt
	var firstBlockMs int64
	if !firstBlockAt.IsZero() {
		firstBlockMs = firstBlockAt.Sub(job.StartedAt).Milliseconds()
	}

	record := conversations.ConversationRecord{
		Role: conversations.RoleAssistant, TurnID: job.TurnID, Blocks: blocks,
		Model: job.Model, Effort: job.effort, PermissionMode: job.PermissionMode,
		ExitCode: &exitCode, Interrupted: interrupted, SessionAnchor: messageUUID,
		ProfileID: job.profileID, Execution: job.execution, Queue: queue,
		StartedAt:    job.StartedAt.UTC().Format(protocol.ConversationTimeFormat),
		FinishedAt:   finishedAt.UTC().Format(protocol.ConversationTimeFormat),
		DurationMs:   finishedAt.Sub(job.StartedAt).Milliseconds(),
		FirstBlockMs: firstBlockMs,
		EndReason:    endReason,
		Terminal:     terminal,
		Usage:        storedUsage,
		Asks:         asks,
		PlayedBy:     job.playedBy,
		AgentRef:     job.agentRef,
		AgentVersion: job.agentVersion,
		RunID:        job.RunID,
		FlowNodeID:   job.FlowNodeID,
		Board:        job.Board,
	}
	succeeded := !interrupted && exitCode == 0 && terminal != harnessapi.TerminalStalled && terminal != harnessapi.TerminalFailed
	if succeeded && strings.TrimSpace(job.PromptText) != briefing.ChainRunCompactCommand {
		record.ExtractForm()
	}
	meta, err := h.store.AppendAndUpdate(job.ConversationID, record, func(stored *conversations.ConversationMeta) {
		stored.RunningAt, stored.RunningTurn = "", ""
		stored.LastExitCode = &exitCode
		if succeeded {
			stored.ContextPending = false
		}
		switch {
		case resumeLost || channelClosed:
			// Clear fork state with a lost parent session; the next turn must start fresh.
			stored.SessionID, stored.SessionLost = "", true
			stored.ForkPending, stored.ForkAnchor = false, ""
		case sessionID != "":
			stored.SessionID, stored.SessionLost = sessionID, false
		}
	})
	if err != nil {
		job.Mu.Lock()
		job.failure = "The reply could not be recorded."
		job.Mu.Unlock()
		turntrace.LogConv.Warn("cannot record a finished turn",
			"conversation", job.ConversationID, "turn", job.TurnID, "error", err)
		return conversations.ConversationMeta{}, false
	}
	if resumeLost || channelClosed {
		harnessapi.LogClaudeWS.Warn("the harness's session could not be resumed",
			"conversation", job.ConversationID, "turn", job.TurnID, "exit_code", exitCode)
		if lost, err := h.store.AppendAndUpdate(job.ConversationID,
			conversations.ConversationRecord{Role: conversations.RoleNotice, TurnID: job.TurnID, Text: conversations.SessionLostNotice}, nil); err == nil {
			meta = lost
		}
	}
	return meta, true
}

// failTurn writes the transcript before reporting failure, as for all turn endings.
// Use emit's gate: a stop may have settled the job while startTurn was assembling the run.
func (h *Engine) FailTurn(job *Turn, message string) {
	job.Mu.Lock()
	job.failure = message
	job.Mu.Unlock()
	meta, recorded := h.FinishTurn(job, -1, true)
	h.Emit(job, turnevents.ErrorFrame(job.ConversationID, turnevents.ErrCodeSpawnFailed, message))
	h.announceSettled(meta, recorded)
}

// announceSettled broadcasts registry state after the turn's own settling frame.
func (h *Engine) announceSettled(meta conversations.ConversationMeta, recorded bool) {
	if !recorded {
		return
	}
	h.BroadcastRegistry(h.ConversationFrame(meta))
}

// resumeFailed identifies a harness's non-zero exit before any session announcement.
// Stops, spawn failures and sign-in refusals say nothing about the requested session.
func (job *Turn) resumeFailed(exitCode int, interrupted bool) bool {
	if interrupted {
		return false
	}
	job.Mu.Lock()
	defer job.Mu.Unlock()
	return job.stopContainer == nil && job.Resumed && exitCode != 0 && !job.SawSession && !job.authRequired
}

func (h *Engine) ConversationFrame(meta conversations.ConversationMeta) map[string]any {
	return map[string]any{
		"type":           "conversation",
		"conversationId": meta.ID,
		"conversation":   conversations.ConversationDtoOf(meta, h.IsRunning(meta.ID)),
	}
}

// consume is the sole stream consumer and appends blocks/asks in harness order.
func (h *Engine) consume(job *Turn, driver harnessapi.HarnessDriver, run harnessapi.HarnessRun, launch launchDriver) {
	defer job.releaseProcess()
	defer job.endTrace("")
	if run.Activity != nil {
		h.consumeWithRecovery(job, driver, run, launch)
		return
	}
	for event := range driver.Events() {
		h.Apply(job, event)
	}
}

func (job *Turn) releaseProcess() {
	job.Mu.Lock()
	defer job.Mu.Unlock()
	pending := job.ProcessPending
	job.ProcessPending = false
	if pending && job.processDone != nil {
		close(job.processDone)
	}
}

// endTrace takes the handle under lock so repeated closes are harmless.
func (job *Turn) endTrace(note string) {
	job.Mu.Lock()
	trace := job.trace
	job.trace = nil
	job.Mu.Unlock()
	if trace == nil {
		return
	}
	trace.Note(note)
	trace.Close()
}

func (h *Engine) Apply(job *Turn, event harnessapi.HarnessEvent) {
	switch event.Kind {
	case harnessapi.EventBlock:
		h.ApplyBlock(job, event)
	case harnessapi.EventAsk:
		h.ApplyAsk(job, event.Ask)
	case harnessapi.EventWithdraw:
		h.CancelPermission(job, event.AskID)
	case harnessapi.EventSession:
		if event.MessageID != "" {
			job.Mu.Lock()
			job.messageUUID = event.MessageID
			job.Mu.Unlock()
		}
		h.applySession(job, event.SessionID)
	case harnessapi.EventQueue:
		job.Mu.Lock()
		job.queue = append([]harnessapi.HarnessQueuedMessage{}, event.Queue...)
		job.Mu.Unlock()
		if h.store != nil {
			if err := h.store.SaveQueue(job.ConversationID, job.TurnID, event.Queue); err != nil {
				turntrace.LogConv.Warn("cannot persist the message queue", "conversation", job.ConversationID, "error", err)
			}
		}
		h.Emit(job, map[string]any{"type": "queue", "messages": event.Queue})
	case harnessapi.EventFailure:
		message := harnessfaults.AbsoluteLimitNotice(event.Message, time.Now())
		job.Mu.Lock()
		if job.IsDone || job.stopRequested {
			job.Mu.Unlock()
			return
		}
		job.FailureNotice = message
		job.authRequired = event.AuthRequired
		job.Mu.Unlock()
		// Credential failures use a separate code so the client can offer sign-in.
		code := turnevents.ErrCodeCLIError
		if event.AuthRequired {
			code = turnevents.ErrCodeNotSignedIn
		}
		h.Emit(job, turnevents.ErrorFrame(job.ConversationID, code, message))
	case harnessapi.EventNotice:
		// Transient notices are displayed without becoming model speech or a failure record.
		if event.Message != "" {
			h.Emit(job, map[string]any{"type": "notice", "text": event.Message})
		}
	case harnessapi.EventToolResult:
		h.applyToolResult(job, event)
	case harnessapi.EventUsage:
		if event.Usage != nil {
			job.Mu.Lock()
			job.Usage = event.Usage
			job.Mu.Unlock()
		}
	case harnessapi.EventDone:
		h.applyDone(job, event)
	}
}

// Persist the session immediately so a killed service can resume it after sweepInterrupted,
// instead of silently starting fresh. finishTurn alone cannot cover a mid-turn shutdown.
func (h *Engine) applySession(job *Turn, sessionID string) {
	job.Mu.Lock()
	fresh := job.SessionID != sessionID
	job.SessionID = sessionID
	// The announced id is the fork's own. Clear the marker even if unchanged,
	// otherwise every subsequent turn would fork again.
	forking := job.forkPending
	job.forkPending = false
	// Even an unchanged announcement rules out the refused-resume diagnosis.
	job.SawSession = true
	job.Mu.Unlock()

	if (fresh || forking) && h.store != nil {
		meta, err := h.store.Update(job.ConversationID, func(stored *conversations.ConversationMeta) {
			stored.SessionID, stored.SessionLost = sessionID, false
			stored.ForkPending, stored.ForkAnchor = false, ""
		})
		if err != nil {
			turntrace.LogConv.Warn("cannot record the harness's session",
				"conversation", job.ConversationID, "turn", job.TurnID, "error", err)
		} else {
			h.BroadcastRegistry(h.ConversationFrame(meta))
		}
	}
	h.Emit(job, map[string]any{"type": "session", "sessionId": sessionID})
}

// applyBlock appends blocks in harness order. Each block arrives once; tool results may arrive later.
func (h *Engine) ApplyBlock(job *Turn, event harnessapi.HarnessEvent) {
	block := event.Block
	if block.At.IsZero() {
		block.At = time.Now()
	}
	if block.Kind == harnessapi.BlockKindText {
		if fault := harnessfaults.NoticeFault(block.Text, job.HarnessName); fault != nil && fault.Limit {
			block.Text = harnessfaults.AbsoluteLimitNotice(block.Text, block.At)
		}
	}
	job.Mu.Lock()
	index := len(job.Blocks)
	if job.FirstBlockAt.IsZero() {
		job.FirstBlockAt = block.At
	}
	job.Blocks = append(job.Blocks, block)
	// The last message id is the resume anchor for a later fork.
	if event.MessageID != "" {
		job.messageUUID = event.MessageID
	}
	job.Mu.Unlock()

	if block.Kind == harnessapi.BlockKindToolUse {
		harnessapi.LogClaudeWS.Info("tool use",
			"user", job.Owner, "conversation", job.ConversationID, "turn", job.TurnID,
			"tool", block.Name, "block", index)
	}
	h.Emit(job, BlockFrame(index, block))
}

// Match a result to the last tool block with that id. Log/drop unmatched results; do not invent calls.
func (h *Engine) applyToolResult(job *Turn, event harnessapi.HarnessEvent) {
	if event.ToolUseID == "" {
		return
	}
	arrived := time.Now()
	job.Mu.Lock()
	defer job.Mu.Unlock()
	for i := len(job.Blocks) - 1; i >= 0; i-- {
		block := &job.Blocks[i]
		if block.Kind != harnessapi.BlockKindToolUse || block.ToolUseID != event.ToolUseID {
			continue
		}
		block.Result = event.ToolResult
		block.IsError = event.ToolIsError
		block.ExitCode = event.ToolExitCode
		block.DurationMs = event.ToolDurationMs
		if block.DurationMs == 0 && !block.At.IsZero() {
			block.DurationMs = arrived.Sub(block.At).Milliseconds()
		}
		return
	}
	harnessapi.LogClaudeWS.Warn("tool result for a call this turn never made",
		"conversation", job.ConversationID, "turn", job.TurnID, "tool_use_id", event.ToolUseID)
}

func (h *Engine) applyDone(job *Turn, event harnessapi.HarnessEvent) {
	exitCode := event.ExitCode
	harnessapi.LogClaudeWS.Info("process finished",
		"user", job.Owner, "conversation", job.ConversationID, "turn", job.TurnID,
		"exit_code", exitCode, "terminal", event.Terminal)
	if event.Terminal != "" {
		job.Mu.Lock()
		job.Terminal = event.Terminal
		job.Mu.Unlock()
	}

	meta, recorded := h.FinishTurn(job, exitCode, false)
	job.Mu.Lock()
	stopped := job.stopRequested
	job.Mu.Unlock()
	if stopped {
		h.emitFinal(job, map[string]any{"type": "stopped"})
		h.announceSettled(meta, recorded)
		return
	}
	// emit suppresses done after a stopped turn; never send a second settling frame.
	h.Emit(job, map[string]any{"type": "done", "exitCode": exitCode})
	h.announceSettled(meta, recorded)
}

// blockFrame sends text/thinking as deltas, including empty redacted thinking,
// so live clients create the same blocks that sync and transcripts retain.
func BlockFrame(index int, block harnessapi.TurnBlock) map[string]any {
	if block.Kind == harnessapi.BlockKindToolUse {
		frame := map[string]any{"type": "tool_use", "index": index, "name": block.Name}
		if block.Input != "" {
			frame["input"] = block.Input
		}
		if block.Detail != "" {
			frame["detail"] = block.Detail
		}
		// Inline results travel with their calls. Later Claude results update the transcript only;
		// sync repairs live clients without a second tool_use frame.
		if block.ToolUseID != "" {
			frame["toolUseId"] = block.ToolUseID
		}
		if block.Result != "" {
			frame["result"] = block.Result
		}
		if block.IsError {
			frame["isError"] = true
		}
		if block.ExitCode != nil {
			frame["exitCode"] = *block.ExitCode
		}
		return frame
	}
	return map[string]any{"type": "output", "index": index, "kind": block.Kind, "data": block.Text}
}

func (h *Engine) HandleStop(c *turnevents.Client, id access.Identity, msg Command) {
	conversationID := strings.TrimSpace(msg.ConversationID)
	if conversationID == "" {
		return
	}
	if !h.mayAct(conversationID, id) {
		harnessapi.LogClaudeWS.Warn("stop refused: not the turn's owner",
			"user", id.User, "socket", socketID(c), "conversation", conversationID)
		h.EmitFor(conversationID, "", turnevents.ErrorFrame(conversationID, turnevents.ErrCodeNotPermitted,
			"This turn was started by another user."))
		return
	}
	h.StopProcess(conversationID, id.User)
}

// Mark superseded before stopping the driver so its draining consumer cannot emit stale output.
func (h *Engine) StopProcess(conversationID, requestedBy string) bool {
	job := h.GetJob(conversationID)
	if job == nil {
		return false
	}
	job.Mu.Lock()
	if job.IsDone {
		job.Mu.Unlock()
		return false
	}
	driver := job.Driver
	if job.stopContainer != nil {
		job.stopContainer()
	}
	deferredSettlement := job.execution != nil || job.stopContainer != nil
	if deferredSettlement {
		job.stopRequested = true
	} else {
		// Claim the interruption before Stop can deliver a final event.
		job.interrupted = true
		job.Superseded = true
	}
	job.Mu.Unlock()
	job.browser.close()
	if deferredSettlement {
		if driver != nil {
			driver.Stop()
		}
		return true
	}

	harnessapi.LogClaudeWS.Info("turn stopped",
		"requested_by", requestedBy, "conversation", conversationID, "turn", job.TurnID,
		"owner", job.Owner, "harness", driver != nil)
	if driver != nil {
		driver.Stop()
	}
	// Notify before settlement can make a board run available to resume.
	if h.ChainRunner != nil {
		h.ChainRunner.OnTurnStopped(conversationID)
	}
	meta, recorded := h.FinishTurn(job, -1, true)
	// emitFinal bypasses superseded but still waits for any frame already being written.
	h.emitFinal(job, map[string]any{"type": "stopped"})
	h.announceSettled(meta, recorded)
	return true
}

// mayAct restricts turn actions to its owner without restricting subscriptions.
// Empty owner/caller permits debug auth mode.
func (h *Engine) mayAct(conversationID string, id access.Identity) bool {
	job := h.GetJob(conversationID)
	if job == nil {
		return true
	}
	if job.Owner == "" || id.User == "" {
		return true
	}
	return job.Owner == id.User
}

// Disconnect only drops subscriptions and the socket; turns and pending asks survive it.
func (h *Engine) AfterConnectionClosed(c *turnevents.Client, id access.Identity) {
	dropped := h.UnsubscribeAll(c)
	h.DropConn(c)
	harnessapi.LogClaudeWS.Info("disconnected",
		"user", id.User, "socket", c.Id, "conversations", len(dropped))
	c.Close()
}

func (h *Engine) janitor(interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-h.janitorStop:
			return
		case now := <-ticker.C:
			h.SweepExpiredJobs(now)
		}
	}
}

// Evict only settled turns older than jobTTL; never evict running turns.
func (h *Engine) SweepExpiredJobs(now time.Time) {
	h.Mu.Lock()
	defer h.Mu.Unlock()
	for conversationID, job := range h.Jobs {
		job.Mu.Lock()
		expired := job.IsDone && !job.ProcessPending && now.Sub(job.FinishedAt) > h.JobTTL
		job.Mu.Unlock()
		if expired {
			harnessapi.LogClaudeWS.Info("turn evicted", "conversation", conversationID)
			delete(h.Jobs, conversationID)
		}
	}
}

func (h *Engine) ActiveTurnCount() int {
	h.Mu.Lock()
	defer h.Mu.Unlock()
	n := 0
	for _, job := range h.Jobs {
		job.Mu.Lock()
		done := job.IsDone && !job.ProcessPending
		job.Mu.Unlock()
		if !done {
			n++
		}
	}
	return n
}

// Live status comes only from the job. Disk metadata records starts for restart recovery,
// not proof that a turn is still running.
func (h *Engine) IsRunning(conversationID string) bool {
	job := h.GetJob(conversationID)
	if job == nil {
		return false
	}
	job.Mu.Lock()
	defer job.Mu.Unlock()
	return !job.IsDone
}

// shutdown drops the registry and stops the janitor and drivers. Leave conversation
// metadata for sweepInterrupted at startup; writing records here would race the shutdown deadline.
func (h *Engine) Shutdown() {
	h.stopOnce.Do(func() { close(h.janitorStop) })
	h.Mu.Lock()
	h.shuttingDown = true
	jobs := make([]*Turn, 0, len(h.Jobs))
	for _, job := range h.Jobs {
		job.Mu.Lock()
		// A driver still in Spawn must be stopped as soon as it returns, too.
		job.Superseded = true
		if job.stopContainer != nil {
			job.stopContainer()
		}
		job.Mu.Unlock()
		jobs = append(jobs, job)
	}
	h.Jobs = map[string]*Turn{}
	h.Mu.Unlock()

	for _, job := range jobs {
		if driver := job.Harness(); driver != nil {
			harnessapi.LogClaudeWS.Info("shutdown kill",
				"conversation", job.ConversationID, "turn", job.TurnID)
			driver.Stop()
		}
	}
}

func (h *Engine) GetJob(conversationID string) *Turn {
	h.Mu.Lock()
	defer h.Mu.Unlock()
	return h.Jobs[conversationID]
}

func (h *Engine) PutJob(conversationID string, job *Turn) {
	h.Mu.Lock()
	defer h.Mu.Unlock()
	h.Jobs[conversationID] = job
}

func (h *Engine) RemoveJob(conversationID string) {
	h.Mu.Lock()
	defer h.Mu.Unlock()
	delete(h.Jobs, conversationID)
}

func socketID(c *turnevents.Client) string {
	if c == nil {
		return "-"
	}
	return c.Id
}

func (h *Engine) HandleDeferred(c *turnevents.Client, id access.Identity, msg Command) {
	job := h.GetJob(strings.TrimSpace(msg.ConversationID))
	if job == nil || !h.mayAct(msg.ConversationID, id) {
		h.EmitTo(c, msg.ConversationID, turnevents.ErrorFrame(msg.ConversationID, turnevents.ErrCodeNoRunningTurn, betweenNoTurnMessage))
		return
	}
	job.Mu.Lock()
	driver, stopped := job.Driver, job.IsDone || job.stopRequested
	job.Mu.Unlock()
	deferred, ok := driver.(harnessapi.HarnessDeferred)
	if !ok || stopped {
		h.EmitTo(c, msg.ConversationID, turnevents.ErrorFrame(msg.ConversationID, turnevents.ErrCodeNoRunningTurn, "This turn does not accept deferred messages"))
		return
	}
	var err error
	if msg.Type == "clear_queue" {
		err = deferred.ClearQueue()
	} else if text := strings.TrimSpace(msg.Text); text != "" {
		err = deferred.FollowUp("queued-"+idgen.RandID(), text)
	}
	if err != nil {
		h.EmitTo(c, msg.ConversationID, turnevents.ErrorFrame(msg.ConversationID, turnevents.ErrCodeNoRunningTurn, err.Error()))
	}
}

func (h *Engine) ForkTranscriptContext(conversationID string) string {
	records, err := h.store.Messages(conversationID)
	if err != nil {
		return ""
	}
	var context strings.Builder
	context.WriteString("Previous conversation transcript, supplied as context for this distinct session:\n<conversation-history>\n")
	for _, record := range records {
		if record.Role != conversations.RoleUser && record.Role != conversations.RoleAssistant {
			continue
		}
		fmt.Fprintf(&context, "%s:\n%s\n", record.Role, record.BlockText())
		// A fresh session needs the field names and choice mappings behind the question.
		if record.Form != nil {
			if request, err := json.Marshal(record.Form); err == nil {
				fmt.Fprintf(&context, "Requested form: %s\n", request)
			}
		}
		for _, block := range record.Blocks {
			if block.Kind == harnessapi.BlockKindToolUse {
				fmt.Fprintf(&context, "Tool %s: %s\n%s\n", block.Name, block.Input, block.Result)
			}
		}
	}
	context.WriteString("</conversation-history>\n\nCurrent message:\n")
	return context.String()
}
