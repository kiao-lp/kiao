package turns

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"kiao/worker/internal/core/access"
	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/errors"
	"kiao/worker/internal/core/mcp"
	"kiao/worker/internal/hybridflow-runner/boards"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	"kiao/worker/internal/hybridflow-runner/conversations"
	turntrace "kiao/worker/internal/hybridflow-runner/conversations/trace"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	harnessfaults "kiao/worker/internal/hybridflow-runner/harnesses/faults"
	"kiao/worker/internal/hybridflow-runner/harnesses/isolated"
	briefing "kiao/worker/internal/hybridflow-runner/harnesses/prompt"
	"kiao/worker/internal/hybridflow-runner/harnesses/protocol"
	turnevents "kiao/worker/internal/hybridflow-runner/turns/events"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

// dcmsRoot resolves the DCMS root for each turn because a symlink may have been repointed.
// On failure, the harness receives only the working directory.
func (h *Engine) dcmsRoot() string {
	root, err := h.cfg.ResolveFolder("")
	if err != nil {
		harnessapi.LogClaudeWS.Warn("cannot resolve the DCMS root; the turn uses its working directory",
			"root", h.cfg.DCMSRoot, "error", err)
		return ""
	}
	return root.AbsolutePath
}

// turnRequest comes from a socket or runner. Folder, session and defaults come only
// from the conversation record.
type TurnRequest struct {
	browser        *browserShare
	FormReplyTo    string
	ConversationID string
	Prompt         string
	Model          string
	Effort         string
	PermissionMode string
	// instructions are managed-agent standing orders in the briefing, recorded separately
	// from the user's prompt.
	Instructions string
	// Runner-only play context: managed agent name, harness reference, run, flow node and board.
	// Recorded in the transcript; empty for chat turns.
	ManagedAgent string
	AgentRef     string
	RunID        string
	FlowNodeID   string
	Board        string
	// HybridflowRequirement is the value of settings.extra.requireHybridflow for the card.
	HybridflowRequirement string
	// nil keeps the conversation setting; false disables extended thinking for this turn.
	thinking *bool
	// attachments are ids from POST /hybridflow-runner/attachments, in the order the user attached them.
	attachments        []string
	responseTokenLimit string
	// images are resolved store files named by a flow node's body. The prompt names their paths;
	// the transcript retains the original markdown rather than attachment records.
	Images []harnessapi.PromptFile
}

func (h *Engine) HandlePrompt(c *turnevents.Client, id access.Identity, msg Command) {
	conversationID := strings.TrimSpace(msg.ConversationID)
	if conversationID == "" {
		// No conversation id means no route for a refusal frame.
		harnessapi.LogClaudeWS.Warn("prompt without a conversation id", "user", id.User, "socket", c.Id)
		return
	}
	// Prompting subscribes, so a client cannot miss its own reply by forgetting to ask for it first.
	h.subscribe(c, conversationID)
	if msg.ResponseTokenLimit != "" && !responseTokenLimitPattern.MatchString(msg.ResponseTokenLimit) {
		h.EmitFor(conversationID, "", turnevents.ErrorFrame(conversationID, turnevents.ErrCodeBadResponseTokenLimit,
			"The response token limit must be a positive decimal string of up to 22 digits."))
		return
	}
	req := TurnRequest{
		ConversationID:     conversationID,
		Prompt:             msg.Prompt,
		Model:              msg.Model,
		Effort:             msg.Effort,
		PermissionMode:     msg.PermissionMode,
		thinking:           msg.Thinking,
		attachments:        msg.Attachments,
		responseTokenLimit: msg.ResponseTokenLimit,
	}
	if msg.BrowserShareID != "" {
		if len(msg.BrowserShareID) > 64 || id.Source == "TURN_TOKEN" || msg.ResumeRunID != "" || strings.TrimSpace(msg.Prompt) == briefing.ChainRunCompactCommand {
			h.EmitTo(c, conversationID, turnevents.ErrorFrame(conversationID, turnevents.ErrCodeBrowserUnavailable, "Share the browser with a regular conversation message."))
			return
		}
		req.browser = newBrowserShare(c, msg.BrowserShareID)
	}
	if runID := strings.TrimSpace(msg.ResumeRunID); runID != "" {
		refuse := func(message string) {
			h.EmitTo(c, conversationID, turnevents.ErrorFrame(conversationID, turnevents.ErrCodeResumeFailed, message))
		}
		if h.ChainRunner == nil {
			refuse("This service has no chain runner.")
		} else if err := h.ChainRunner.ResumeWithPrompt(id, runID, req, refuse); err != nil {
			refuse(err.Error())
		}
		return
	}
	h.StartTurnFor(c, id, req)
}

// startTurnFor validates and spawns; c is nil for in-process callers and used only for logging.
// Validate request fields before consulting resources so capacity cannot mask malformed requests.
// Failures after recording a turn return a settled job, not a refusal.
func (h *Engine) StartTurnFor(c *turnevents.Client, id access.Identity, req TurnRequest) (*Turn, *harnessfaults.TurnRefusal) {
	conversationID := strings.TrimSpace(req.ConversationID)
	refuse := func(code, message string) (*Turn, *harnessfaults.TurnRefusal) {
		harnessapi.LogClaudeWS.Warn("prompt refused",
			"user", id.User, "socket", socketID(c), "conversation", conversationID, "code", code)
		h.EmitFor(conversationID, "", turnevents.ErrorFrame(conversationID, code, message))
		return nil, &harnessfaults.TurnRefusal{Code: code, Message: message}
	}

	// Never interpret an unknown mode as a different permission policy.
	if req.PermissionMode != "" && !runnerconfig.KnownPermissionMode(req.PermissionMode) {
		return refuse(turnevents.ErrCodeUnknownPermissionMode, "Unknown permission mode: "+req.PermissionMode)
	}
	// Check explicit deployment policy before reading the conversation; check its stored mode below.
	if !h.cfg.AllowsPermissionMode(req.PermissionMode) {
		return refuse(turnevents.ErrCodeBypassDisabled, turnevents.BypassDisabledMessage)
	}
	if len(req.attachments) > harnessapi.MaxPromptAttachments {
		return refuse(turnevents.ErrCodeBadAttachment, fmt.Sprintf(
			"A message may carry at most %d attachments; this one carries %d.",
			harnessapi.MaxPromptAttachments, len(req.attachments)))
	}
	if h.store == nil {
		return refuse(turnevents.ErrCodeUnknownConversation, "This service has no conversation registry.")
	}
	meta, err := h.store.Get(conversationID)
	if err != nil {
		return refuse(turnevents.ErrCodeUnknownConversation, "This conversation no longer exists.")
	}
	if h.cfg.RequireAgentPackages && !meta.AgentVersion.HasPackage() {
		return refuse(turnevents.ErrCodeAgentPackageRequired, "Fork this conversation with a published agent to start a turn.")
	}
	// Recheck stored policy so conversations cannot retain bypass after it is disabled.
	// Refuse rather than silently run a mode different from the displayed one.
	if !h.cfg.AllowsPermissionMode(protocol.OrDefault(req.PermissionMode, meta.PermissionMode)) {
		return refuse(turnevents.ErrCodeBypassDisabled, turnevents.BypassDisabledMessage)
	}
	// Native sessions belong to the harness that created them.
	if _, ok := h.Harnesses.ExecutionEntry(meta.Harness, meta.ContainerProfile); !ok {
		return refuse(turnevents.ErrCodeUnknownHarness,
			"This conversation runs on "+protocol.OrDefault(meta.Harness, "a harness")+
				", which this service no longer offers. Fork it with an agent on an available harness to continue.")
	}
	// Harness support is a separate gate from deployment policy: Codex cannot fulfil manual asks.
	mode := protocol.OrDefault(req.PermissionMode, protocol.OrDefault(meta.PermissionMode, h.cfg.DefaultPermissionMode()))
	if !h.Harnesses.ExecutionMode(meta.Harness, mode, meta.ContainerProfile) {
		return refuse(turnevents.ErrCodeModeUnsupported, harnessapi.ModeUnsupportedMessage(h.Harnesses.Label(meta.Harness), mode))
	}
	// Re-resolve each turn: renames, deletions or symlinks outside the store must prevent spawning.
	folder, err := h.cfg.ResolveFolder(meta.Folder)
	if err != nil {
		return refuse(turnevents.ErrCodeBadFolder, "The conversation's folder is unusable: "+faults.ClientMessage(err))
	}
	// Missing attachments must refuse the turn; silently dropping them would misrepresent its context.
	attachments, err := h.ResolveAttachments(req.attachments)
	if err != nil {
		return refuse(turnevents.ErrCodeBadAttachment, err.Error())
	}

	return h.startTurn(c, id, meta, folder, req, attachments)
}

// Preserve attachment order so references such as "the first screenshot" remain meaningful.
func (h *Engine) ResolveAttachments(ids []string) ([]conversations.ClaudeAttachment, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	if h.Attachments == nil {
		return nil, errors.New("This service stores no attachments.")
	}
	resolved := make([]conversations.ClaudeAttachment, 0, len(ids))
	for _, id := range ids {
		found, err := h.Attachments.Resolve(strings.TrimSpace(id))
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return nil, errors.New("An attached file is no longer on the server. " +
					"Attach it again and send the message once more.")
			}
			return nil, errors.New("An attachment could not be read: " + err.Error())
		}
		resolved = append(resolved, found)
	}
	return resolved, nil
}

// startTurn reserves the conversation and records the prompt before spawning.
// Once recorded, failures settle the job through failTurn and return it with failure set.
func (h *Engine) startTurn(c *turnevents.Client, id access.Identity, meta conversations.ConversationMeta,
	folder runnerconfig.ResolvedFolder, req TurnRequest, attachments []conversations.ClaudeAttachment) (*Turn, *harnessfaults.TurnRefusal) {
	var uploadFiles []string
	executionDir := folder.AbsolutePath
	if meta.ContainerProfile != "" {
		layout, err := h.cfg.Containers.ResolveLayout(meta.ContainerProfile, meta.ContainerRevision, folder.AbsolutePath)
		if err != nil {
			h.EmitFor(meta.ID, "", turnevents.ErrorFrame(meta.ID, "profile_unavailable", err.Error()))
			return nil, &harnessfaults.TurnRefusal{Code: "profile_unavailable", Message: err.Error()}
		}
		executionDir = layout.Directory
		attachments = slices.Clone(attachments)
		for i, att := range attachments {
			if !slices.Contains(uploadFiles, att.Path) {
				uploadFiles = append(uploadFiles, att.Path)
			}
			attachments[i].Path = filepath.Join(containerexec.AttachmentDir, att.ID)
		}
		req.Images = slices.Clone(req.Images)
		for i, image := range req.Images {
			path, err := layout.MountedPath(image.Path)
			if err != nil {
				h.EmitFor(meta.ID, "", turnevents.ErrorFrame(meta.ID, turnevents.ErrCodeBadAttachment, err.Error()))
				return nil, &harnessfaults.TurnRefusal{Code: turnevents.ErrCodeBadAttachment, Message: err.Error()}
			}
			req.Images[i].Path = path
		}
	}
	prepared, refusal := h.prepareTurn(id, meta, folder, req, attachments)
	if refusal != nil {
		frame := turnevents.ErrorFrame(meta.ID, refusal.Code, refusal.Message)
		if refusal.Package != nil {
			frame["package"] = refusal.Package
		}
		if refusal.Code == turnevents.ErrCodeBrowserUnavailable && c != nil {
			h.EmitTo(c, meta.ID, frame)
			return nil, refusal
		}
		h.EmitFor(meta.ID, "", frame)
		return nil, refusal
	}
	for _, task := range h.tasksForTurn(meta, req) {
		prepared.runInstructions += "\n\n" + task.Instructions()
	}
	compact := strings.TrimSpace(req.Prompt) == briefing.ChainRunCompactCommand
	if !compact && !id.CardTest {
		prepared.runInstructions += "\n\n" + briefing.FormInstructions
	}
	if id.CardTest {
		prepared.runInstructions += "\n\n" + boards.CardTestReplyInstructions
	}
	if req.RunID != "" && req.FlowNodeID != "" && !compact {
		prepared.runInstructions += "\n\n" + boards.TaskStatusInstructions
	}

	job := &Turn{
		browser:          req.browser,
		ConversationID:   meta.ID,
		profileID:        prepared.profileID,
		execution:        prepared.pi.Execution(),
		TurnID:           prepared.turnID,
		Owner:            id.User,
		Folder:           folder.StorePath,
		workingDirectory: folder.AbsolutePath,
		PromptText:       req.Prompt,
		Model:            prepared.model,
		effort:           prepared.effort,
		PermissionMode:   prepared.permissionMode,
		thinking:         prepared.thinking,
		HarnessName:      prepared.harnessName,
		instructions:     prepared.instructions,
		playedBy:         prepared.playedBy,
		agentRef:         prepared.agentRef,
		agentVersion:     prepared.agentVersion,
		RunID:            req.RunID,
		FlowNodeID:       req.FlowNodeID,
		Board:            req.Board,
		Resumed:          strings.TrimSpace(meta.SessionID) != "",
		// ForkPending alone cannot branch: a parent session must also exist.
		forkPending:    meta.ForkPending && strings.TrimSpace(meta.SessionID) != "",
		Settled:        make(chan struct{}),
		ProcessPending: true,
		processDone:    make(chan struct{}),
	}
	if prepared.pi != nil {
		job.InstallationID = prepared.pi.Profile.InstallationID
	}
	var containerCtx context.Context
	if meta.ContainerProfile != "" {
		containerCtx, job.stopContainer = context.WithCancel(context.Background())
	}
	job.StartedAt = time.Now()
	// Capture before publishing the job: applySession clears forkPending asynchronously.
	// The anchor only has meaning with the fork it cuts.
	forkSession, forkAnchor := job.forkPending, meta.ForkAnchor
	if code, message := h.reserveTurn(job); code != "" {
		if job.stopContainer != nil {
			job.stopContainer()
		}
		harnessapi.LogClaudeWS.Warn("turn refused",
			"user", id.User, "conversation", meta.ID, "code", code, "max_turns", h.MaxTurns)
		h.EmitFor(meta.ID, "", turnevents.ErrorFrame(meta.ID, code, message))
		return nil, &harnessfaults.TurnRefusal{Code: code, Message: message}
	}

	harnessapi.LogClaudeWS.Info("prompt received",
		"user", id.User, "socket", socketID(c), "conversation", meta.ID, "turn", job.TurnID,
		"harness", job.HarnessName, "model", job.Model, "effort", job.effort,
		"thinking", job.thinking, "permission_mode", job.PermissionMode,
		"folder", folder.StorePath, "resumed", job.Resumed, "prompt_chars", len(req.Prompt),
		"attachments", len(attachments), "images", len(req.Images))

	// Compose once so the driver and transcript get the same model context.
	job.composedPrompt = PromptWithContext(req.Prompt, attachments, req.Images)
	if (meta.ContextPending || req.FormReplyTo != "") && meta.SessionID == "" {
		job.composedPrompt = h.ForkTranscriptContext(meta.ID) + job.composedPrompt
	}
	if req.responseTokenLimit != "" && !bareSlashCommand.MatchString(req.Prompt) {
		job.composedPrompt += "\n\nFor this turn, use at most " + req.responseTokenLimit +
			" tokens total in your messages to me. Keep your replies complete within that budget."
	}
	dcmsRoot := h.dcmsRoot()
	if meta.ContainerProfile != "" {
		dcmsRoot = containerexec.WorkspaceDir
		if folder.StorePath != "" {
			dcmsRoot = ""
			prepared.runInstructions += "\n\nThe conversation working directory " + executionDir + " corresponds to the DCMS folder /" + folder.StorePath + ". MCP file paths are relative to that working directory."
		}
	}
	job.systemPrompt = briefing.HarnessBriefingWith(dcmsRoot, prepared.runInstructions)

	// Write the user record before spawning so sweepInterrupted always has a dangling prompt to close.
	meta, err := h.store.AppendAndUpdate(meta.ID, conversations.ConversationRecord{
		Role: conversations.RoleUser, Text: req.Prompt, TurnID: job.TurnID, FormReplyTo: req.FormReplyTo,
		ProfileID: job.profileID, Execution: job.execution,
		Model: job.Model, Effort: job.effort, PermissionMode: job.PermissionMode,
		Attachments:    attachmentRecords(attachments),
		ComposedPrompt: job.composedPrompt,
		SystemPrompt:   job.systemPrompt,
		Instructions:   job.instructions,
		PlayedBy:       job.playedBy,
		AgentRef:       job.agentRef,
		AgentVersion:   job.agentVersion,
		RunID:          req.RunID,
		FlowNodeID:     req.FlowNodeID,
		Board:          req.Board,
	}, func(stored *conversations.ConversationMeta) {
		stored.Model, stored.Effort = job.Model, job.effort
		stored.ProfileID = job.profileID
		stored.PermissionMode, stored.Thinking = job.PermissionMode, job.thinking
		stored.RunningAt = protocol.NowConversationTime()
		stored.RunningTurn = job.TurnID
	})
	if err != nil {
		// No consumer will settle this unspawned job; release the reservation explicitly.
		if job.stopContainer != nil {
			job.stopContainer()
		}
		job.releaseProcess()
		h.RemoveJob(job.ConversationID)
		if errors.Is(err, conversations.ErrFormClosed) {
			h.EmitFor(job.ConversationID, "", turnevents.ErrorFrame(job.ConversationID, turnevents.ErrCodeFormReply, err.Error()))
			return nil, &harnessfaults.TurnRefusal{Code: turnevents.ErrCodeFormReply, Message: err.Error()}
		}
		harnessapi.LogClaudeWS.Error("cannot record the prompt", "conversation", job.ConversationID, "error", err)
		const message = "The message could not be recorded, so no turn was started."
		h.EmitFor(job.ConversationID, "", turnevents.ErrorFrame(job.ConversationID, turnevents.ErrCodeSpawnFailed, message))
		return nil, &harnessfaults.TurnRefusal{Code: turnevents.ErrCodeSpawnFailed, Message: message}
	}

	// The prompt is on record; subsequent failures must settle it through failTurn.
	failWith := func(message string, err error) (*Turn, *harnessfaults.TurnRefusal) {
		defer job.releaseProcess()
		harnessapi.LogClaudeWS.Error("spawn failed",
			"user", id.User, "conversation", job.ConversationID, "turn", job.TurnID, "error", err)
		// No driver stream will close this trace after a failed spawn.
		job.endTrace(message)
		h.FailTurn(job, message)
		return job, nil
	}
	fail := func(prefix string, err error) (*Turn, *harnessfaults.TurnRefusal) {
		return failWith(prefix+": "+err.Error(), err)
	}

	mcpConfig := ""
	if prepared.renderer != nil && !harnessapi.ImageHarness(meta.Harness, meta.ContainerProfile) {
		relayed := prepared.servers
		var err error
		if meta.ContainerProfile == "" {
			relayed, err = mcp.RelayStdio(relayed)
		}
		if err != nil {
			return fail("The turn could not be given its tools", err)
		}
		mcpConfig, err = prepared.renderer.RenderMCP(relayed)
		if err != nil {
			return fail("The turn could not be given its tools", err)
		}
	}

	if meta.ContainerProfile == "" && h.NeedsTurnToken(prepared.servers) {
		token, err := h.TurnTokens.Issue(id, job.ConversationID+"/"+job.TurnID)
		if err != nil {
			return fail("The turn could not be given its tools", err)
		}
		job.Mu.Lock()
		stopped := job.IsDone || job.Superseded
		if !stopped {
			job.mcpToken = token
		}
		job.Mu.Unlock()
		if stopped {
			h.TurnTokens.Revoke(token)
			job.releaseProcess()
			return job, nil
		}
	}

	// Open before spawn so failures have a trace too; redact the MCP credential.
	// The driver writes runtime details; the hub closes the trace after the stream ends.
	trace := h.store.OpenTurnTrace(job.ConversationID, job.TurnID, meta.TraceStream, []string{job.mcpToken})
	job.Mu.Lock()
	job.trace = trace
	job.Mu.Unlock()
	trace.Run(turntrace.TraceRun{
		Conversation: job.ConversationID, Turn: job.TurnID,
		Harness: harnessapi.ResolvedHarness(job.HarnessName), Owner: job.Owner,
		ProfileID: job.profileID, Execution: job.execution,
		Folder: job.Folder, WorkingDirectory: executionDir, DCMSRoot: dcmsRoot,
		Model: job.Model, Effort: job.effort, PermissionMode: job.PermissionMode, Thinking: job.thinking,
		AllowBypass: h.cfg.BypassEnabled,
		Session:     meta.SessionID, ForkSession: forkSession, ResumeAt: forkAnchor,
		MCPServers: turntrace.TraceMCPServers(prepared.servers), MCPConfig: mcpConfig, MCPToken: job.mcpToken != "", MCPDiagnostics: prepared.mcpFailures,
		PlayedBy: job.playedBy, RunID: req.RunID, FlowNodeID: req.FlowNodeID, Board: req.Board,
		AgentRef: job.agentRef, AgentVersion: string(job.agentVersion),
	})

	if meta.AgentVersion != nil && meta.AgentVersion.Commit != "" && job.FlowNodeID != "" {
		configuration := *meta.AgentVersion
		configuration.ResolvedModel = job.Model
		configuration.ResolvedEffort = job.effort
		configuration.ResolvedProfileID = meta.ProfileID
		configuration.RequireHybridflow = prepared.requireHybridflow
		if prepared.pi != nil {
			configuration.ResolvedProfile, _ = json.Marshal(prepared.pi.Profile)
		}
		provenance := boards.TaskExecution{ID: job.TurnID, FlowNodeID: job.FlowNodeID, ConversationID: job.ConversationID, TurnID: job.TurnID, RunnerID: h.cfg.CurrentRunnerID(), RunID: job.RunID, Harness: job.HarnessName, Model: job.Model, Effort: job.effort, Agent: &configuration, At: job.StartedAt}
		upstream := boards.ConfiguredStore(h.cfg)
		if err := upstream.RecordExecution(job.Board, provenance); err != nil {
			return fail("The task execution could not be recorded", err)
		}
	}
	var unavailable []string
	for _, failure := range prepared.mcpFailures {
		if failure.Server != ".mcp.json" {
			unavailable = append(unavailable, failure.Server)
		}
	}
	run := harnessapi.HarnessRun{
		ProfileID: job.profileID, Pi: prepared.pi, Images: prepared.nativeImages, Compact: compact,
		Conversation: job.ConversationID, Turn: job.TurnID, ConversationDirectory: h.store.ConvDir(job.ConversationID),
		Prompt:           job.composedPrompt,
		WorkingDirectory: job.workingDirectory, DCMSRoot: dcmsRoot,
		Model: job.Model, Effort: job.effort, PermissionMode: job.PermissionMode, Thinking: job.thinking,
		Instructions:   prepared.runInstructions,
		AllowBypass:    h.cfg.BypassEnabled,
		SessionID:      meta.SessionID,
		ForkSession:    forkSession,
		ResumeAt:       forkAnchor,
		MCPConfig:      mcpConfig,
		MCPToken:       job.mcpToken,
		MCPUnavailable: unavailable,
		Trace:          trace,
	}
	if meta.ContainerProfile != "" {
		model, _, _ := strings.Cut(job.Model, "@")
		run.Context, run.ContainerProfile, run.ContainerRevision = containerCtx, meta.ContainerProfile, meta.ContainerRevision
		run.Container = &containerexec.AgentResources{Harness: meta.Harness, Conversation: meta.ID, Model: model, Resume: meta.SessionID != "", Attachments: uploadFiles}
		if prepared.agentPackage != nil {
			run.Container.Package = prepared.agentPackage.Root
		}
	}
	prefs, err := h.Harnesses.RetryPreferences(job.HarnessName)
	if err != nil {
		harnessapi.LogClaudeWS.Warn("could not read harness retry settings", "harness", job.HarnessName, "error", err)
	}
	run.ConfigureStallRecovery(prefs.RetryStalledTurns)
	launch := func(input harnessapi.HarnessRun) (harnessapi.HarnessDriver, error) {
		if prepared.agentPackage != nil {
			if err := prepared.agentPackage.EnsureIntact(); err != nil {
				return nil, fmt.Errorf("The agent package could not be verified before launch: %w", err)
			}
		}
		var driver harnessapi.HarnessDriver
		if harnessapi.ImageHarness(meta.Harness, meta.ContainerProfile) {
			driver = isolated.New(h.cfg.Containers, prepared.servers)
		} else {
			driver = prepared.harness.Driver()
		}
		return driver, driver.Spawn(input)
	}
	// Relay the driver's user-facing spawn error verbatim.
	driver, err := launch(run)
	if err != nil {
		return failWith(err.Error(), err)
	}

	// Publish the driver under job.mu only after spawn succeeds. A stop may already have settled
	// the reserved job; then stop the driver and drain its events to reap it, without emitting them.
	job.Mu.Lock()
	settled := job.IsDone || job.Superseded
	stopRequested := job.stopRequested
	if !settled {
		job.Driver = driver
		job.activity = run.Activity
	}
	job.Mu.Unlock()
	if settled {
		driver.Stop()
		go func() {
			defer job.releaseProcess()
			for range driver.Events() {
			}
			job.endTrace("stopped before its stream was read")
		}()
		return job, nil
	}

	if stopRequested {
		driver.Stop()
	}
	// Broadcast registry state before start so every tab's list already marks the conversation busy.
	h.BroadcastRegistry(h.ConversationFrame(meta))
	h.Emit(job, map[string]any{
		"type": "start", "model": job.Model, "effort": job.effort, "thinking": job.thinking,
		"permissionMode": job.PermissionMode, "harness": harnessapi.ResolvedHarness(job.HarnessName), "folder": job.Folder,
		"startedAt": job.StartedAt.UnixMilli(),
	})

	go h.consume(job, driver, run, launch)
	return job, nil
}

// bareSlashCommand excludes arguments and prose, even if they start with a slash.
var bareSlashCommand = regexp.MustCompile(`^\s*/[A-Za-z0-9][A-Za-z0-9_:.-]*\s*$`)

var responseTokenLimitPattern = regexp.MustCompile(`^[1-9][0-9]{0,21}$`)

// promptWithContext adds absolute paths for attachments and linked store images.
// Bare slash commands bypass notes: commands such as /compact treat appended text as arguments.
// Commands with arguments are treated as ordinary messages.
func PromptWithContext(prompt string, attachments []conversations.ClaudeAttachment, images []harnessapi.PromptFile) string {
	if bareSlashCommand.MatchString(prompt) {
		return prompt
	}
	if len(attachments) == 0 && len(images) == 0 {
		return prompt
	}
	var sb strings.Builder
	sb.WriteString(prompt)
	if len(attachments) > 0 {
		sb.WriteString("\n\n---\nThe user attached ")
		if len(attachments) == 1 {
			sb.WriteString("this file")
		} else {
			sb.WriteString("these files")
		}
		sb.WriteString(" to the message above. Read them with the Read tool — the paths are absolute, " +
			"so use them as written:\n")
		for _, att := range attachments {
			fmt.Fprintf(&sb, "- %s (%s, %d bytes)\n", att.Path, att.MediaType, att.Size)
		}
		sb.WriteString("---")
	}
	if len(images) > 0 {
		sb.WriteString("\n\n---\nThe message above links ")
		if len(images) == 1 {
			sb.WriteString("this image, a file of the store. Read it with the Read tool — the path is " +
				"absolute, so use it as written:\n")
		} else {
			sb.WriteString("these images, files of the store. Read them with the Read tool — the paths " +
				"are absolute, so use them as written:\n")
		}
		for _, image := range images {
			fmt.Fprintf(&sb, "- %s (%s, %d bytes)\n", image.Path, image.MediaType, image.Size)
		}
		sb.WriteString("---")
	}
	return sb.String()
}

// Omit host paths from durable attachment records; they need not remain valid.
func attachmentRecords(attachments []conversations.ClaudeAttachment) []conversations.ConversationAttachment {
	if len(attachments) == 0 {
		return nil
	}
	records := make([]conversations.ConversationAttachment, 0, len(attachments))
	for _, att := range attachments {
		records = append(records, conversations.ConversationAttachment{
			ID: att.ID, Name: att.Name, Size: att.Size, MediaType: att.MediaType,
		})
	}
	return records
}
