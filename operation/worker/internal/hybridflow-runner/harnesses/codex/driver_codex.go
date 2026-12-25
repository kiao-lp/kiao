package codex

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/equipment"
	pkgEquipment "kiao/worker/internal/core/equipment"
	pkgProcess "kiao/worker/internal/core/process"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	turntrace "kiao/worker/internal/hybridflow-runner/conversations/trace"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	briefing "kiao/worker/internal/hybridflow-runner/harnesses/prompt"
	"kiao/worker/internal/hybridflow-runner/harnesses/protocol"
	"os"
	"os/exec"
	"sort"
	"strings"
	"sync"
)

// codexAgent adapts `codex exec --json`: one process per turn, with JSONL events on stdout.
// Automatic approval review runs inside Codex. Answer and Say return errors.
type CodexHarness struct {
	cfg *runnerconfig.Config
	// Replaceable in tests to exercise spawn failures without a CLI.
	Binary string

	OptionsService *CodexOptionsService
	usage          *CodexUsageService
	Login          *CodexLoginService
}

const CodexBinaryName = "codex"

// Quota comes from the app server; exec reports only per-turn usage (codex_usage.go).
var (
	_ harnessapi.Harness            = (*CodexHarness)(nil)
	_ harnessapi.HarnessOptions     = (*CodexHarness)(nil)
	_ harnessapi.HarnessUsage       = (*CodexHarness)(nil)
	_ harnessapi.HarnessMCP         = (*CodexHarness)(nil)
	_ harnessapi.HarnessAuth        = (*CodexHarness)(nil)
	_ harnessapi.HarnessDeviceLogin = (*CodexHarness)(nil)
	_ harnessapi.HarnessAPIKeyLogin = (*CodexHarness)(nil)
)

func NewCodexHarness(cfg *runnerconfig.Config) *CodexHarness {
	return &CodexHarness{
		cfg:            cfg,
		Binary:         CodexBinaryName,
		OptionsService: newCodexOptionsService(cfg),
		usage:          newCodexUsageService(),
		Login:          NewCodexLoginService(cfg),
	}
}

func (a *CodexHarness) Driver() harnessapi.HarnessDriver {
	return &CodexDriver{cfg: a.cfg, Binary: a.Binary, EventStream: make(chan harnessapi.HarnessEvent)}
}

func (a *CodexHarness) Options() harnessapi.HarnessOptionsDto { return a.OptionsService.Get() }

func (a *CodexHarness) Usage() (harnessapi.HarnessUsageDto, error) { return a.usage.GetUsage() }

func (a *CodexHarness) AuthStatus() (harnessapi.HarnessAuthStatusDto, error) { return a.Login.Status() }

func (a *CodexHarness) DeviceLoginEnabled() bool { return a.Login.Enabled }

func (a *CodexHarness) DeviceLoginStart() (string, string, error) { return a.Login.StartDevice() }

func (a *CodexHarness) DeviceLoginStatus() (bool, bool, string, error) { return a.Login.DeviceStatus() }

func (a *CodexHarness) DeviceLoginCancel() bool { return a.Login.CancelDevice() }

func (a *CodexHarness) DeviceLoginHostCommand() string { return "codex login --device-auth" }

func (a *CodexHarness) DeviceLoginShutdown() { a.Login.ShutdownDevice() }

func (a *CodexHarness) APIKeyLoginEnabled() bool { return a.Login.Enabled }

func (a *CodexHarness) SubmitAPIKey(key string) (bool, string, error) { return a.Login.submitKey(key) }

func (a *CodexHarness) APIKeyHostCommand() string { return "codex login --with-api-key" }

func (a *CodexHarness) RenderMCP(servers []pkgEquipment.MCPServer) (string, error) {
	return buildCodexMCPConfig(servers), nil
}

type codexRun struct {
	model, effort, permissionMode, sessionID string
	instructions                             string
	// False suppresses reasoning summaries, not model reasoning.
	thinking bool
	// Absolute DCMS root, conveyed through the briefing rather than --add-dir.
	dcmsRoot string
	// Rendered mcp_servers table; credentials still use ${KIAO_MCP_TURN_TOKEN}.
	mcpConfig        string
	mcpToken         string
	ignoreUserConfig bool
	// Deployment permission, checked again at flag construction so new callers fail closed.
	allowBypass bool
}

func (d *CodexDriver) runFor(run harnessapi.HarnessRun) codexRun {
	ignoreUserConfig := false
	if d.cfg != nil {
		ignoreUserConfig = d.cfg.CodexIgnoreUserConfig
	}
	return codexRun{
		model:            run.Model,
		effort:           run.Effort,
		permissionMode:   run.PermissionMode,
		instructions:     run.Instructions,
		sessionID:        run.SessionID,
		thinking:         run.Thinking,
		dcmsRoot:         run.DCMSRoot,
		mcpConfig:        run.MCPConfig,
		mcpToken:         run.MCPToken,
		ignoreUserConfig: ignoreUserConfig,
		allowBypass:      run.AllowBypass,
	}
}

// codexArgs uses stdin for the prompt to avoid exposing it through ps or hitting argv limits.
func codexArgs(run codexRun) ([]string, error) {
	args := []string{"exec"}
	session := strings.TrimSpace(run.sessionID)
	if session != "" {
		// Recent Codex defaults to the thread's saved directory. Pass --cd before
		// resume so Codex uses the directory selected for this turn.
		args = append(args, "--cd", ".", "resume")
	}
	// DCMS serves arbitrary folders, including those outside git repositories.
	args = append(args, "--json", "--skip-git-repo-check")
	switch run.permissionMode {
	case runnerconfig.PermissionModeAuto:
		// Equivalent to --approve-for-me, which exec resume does not accept.
		args = append(args, "-c", `approvals_reviewer="auto_review"`,
			"-c", `approval_policy="on-request"`, "-c", `sandbox_mode="workspace-write"`)
	case runnerconfig.PermissionModeBypass:
		if !run.allowBypass {
			return nil, errors.New("Codex bypass permissions is disabled")
		}
		args = append(args, "--dangerously-bypass-approvals-and-sandbox")
	default:
		return nil, errors.New(harnessapi.ModeUnsupportedMessage("Codex", run.permissionMode))
	}
	args = append(args,
		// developer_instructions adds to the model instructions; model_instructions_file replaces them.
		"-c", "developer_instructions="+tomlString(briefing.HarnessBriefingWith(run.dcmsRoot, run.instructions)))
	if model := strings.TrimSpace(run.model); model != "" {
		// The worker encodes the service tier as model@tier; the CLI takes separate values.
		if slug, tier, ok := strings.Cut(model, "@"); ok && slug != "" && tier != "" {
			model = slug
			args = append(args, "-c", "service_tier="+tomlString(tier))
			if tier == "fast" || tier == "priority" {
				args = append(args, "-c", "features.fast_mode=true")
			}
		}
		args = append(args, "-m", model)
	}
	if effort := strings.TrimSpace(run.effort); effort != "" {
		args = append(args, "-c", "model_reasoning_effort="+tomlString(effort))
	}
	if !run.thinking {
		args = append(args, "-c", `model_reasoning_summary="none"`)
	}
	if table := strings.TrimSpace(run.mcpConfig); table != "" {
		// Credential substitution and its exposure tradeoff are documented in codex_mcp.go.
		args = append(args, "-c", "mcp_servers="+strings.ReplaceAll(table, equipment.MCPTokenPlaceholder, run.mcpToken))
		if run.ignoreUserConfig {
			// --ignore-user-config removes all user configuration, including providers and model
			// catalogues, not just MCP servers. Opt in only when the deployment owns CODEX_HOME.
			args = append(args, "--ignore-user-config")
		}
	}
	if session != "" {
		args = append(args, session)
	}
	return append(args, "-"), nil
}

// codexDriver owns one supervised process tree and is never reused.
type CodexDriver struct {
	cfg     *runnerconfig.Config
	Binary  string
	run     harnessapi.HarnessRun
	rollout *codexRolloutIndex
	// Only the stream reader writes this. A turn.failed verdict survives process cleanup.
	terminal string

	// Unbuffered: hub delivery backpressures CLI reads.
	EventStream chan harnessapi.HarnessEvent

	mu sync.Mutex
	// stopped latches Stop before the supervisor is published, so an early
	// cancellation is not lost. Reaping is independent of protocol reads.
	Process   *pkgProcess.SupervisedHarnessProcess
	container *containerexec.Process
	stopped   bool

	// Keep stderr diagnostics for failures absent from the JSONL stream (login, config, MCP).
	errMu   sync.Mutex
	stderr  []string
	errDone chan struct{}
}

var _ harnessapi.HarnessDriver = (*CodexDriver)(nil)

const maxCodexStderrLines = 20

// Spawn must close stdin after the prompt: exec waits for EOF before starting the turn.
func (d *CodexDriver) Spawn(run harnessapi.HarnessRun) error {
	d.run = run
	options := d.runFor(run)
	if run.RequiresContainer() {
		return d.spawnContainer(run, options)
	}
	if !options.ignoreUserConfig {
		options.mcpConfig = excludeUnavailableMCP(d.Binary, run.WorkingDirectory, options.mcpConfig, run.MCPUnavailable)
	}
	args, err := codexArgs(options)
	if err != nil {
		return err
	}
	cmd := exec.Command(d.Binary, credentialArgs(args...)...)
	cmd.Dir = run.WorkingDirectory
	cmd.Env = os.Environ()
	if d.cfg != nil && d.cfg.Native != nil && run.ConversationDirectory != "" {
		ignoreUserConfig := options.ignoreUserConfig && strings.TrimSpace(options.mcpConfig) != ""
		d.rollout = newCodexRolloutIndex(cmd, d.cfg.Native, run.ConversationDirectory, ignoreUserConfig)
		if oldHome := d.rollout.pendingHome(run.SessionID); oldHome != "" {
			if err := d.persistRolloutPath(run.SessionID, oldHome); err != nil {
				if errors.Is(err, errCodexJournalUnavailable) {
					return err
				}
				d.logRolloutError(err)
			}
		}
	}

	stdinR, stdin, err := os.Pipe()
	if err != nil {
		return notStartedCodex(err)
	}
	defer stdinR.Close()
	cmd.Stdin = stdinR
	// Keep prose stderr separate from JSONL stdout to avoid malformed protocol events.
	outR, outW, err := os.Pipe()
	if err != nil {
		stdin.Close()
		return notStartedCodex(err)
	}
	errR, errW, err := os.Pipe()
	if err != nil {
		stdin.Close()
		outR.Close()
		outW.Close()
		return notStartedCodex(err)
	}
	cmd.Stdout = outW
	cmd.Stderr = errW

	process, err := pkgProcess.StartSupervisedHarness(cmd)
	if err != nil {
		stdin.Close()
		outW.Close()
		outR.Close()
		errW.Close()
		errR.Close()
		return notStartedCodex(err)
	}
	stdinR.Close() // only the supervised launcher retains the prompt's read end
	outW.Close()   // parent drops its write ends; the child keeps its dups
	errW.Close()

	d.mu.Lock()
	d.Process = process
	d.errDone = make(chan struct{})
	if d.stopped {
		process.Stop()
	}
	d.mu.Unlock()

	_, writeErr := io.WriteString(stdin, run.Prompt)
	closeErr := stdin.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		// Kill and reap: no goroutine is draining the output pipes yet.
		d.Stop()
		<-process.Done
		outR.Close()
		errR.Close()
		return fmt.Errorf("The prompt could not be sent to Codex: %w", err)
	}

	harnessapi.LogClaudeWS.Info("spawned",
		"harness", harnessapi.HarnessCodex, "conversation", run.Conversation, "turn", run.Turn,
		"pid", process.Pid, "supervisor_pid", process.Cmd.Process.Pid,
		"work_dir", run.WorkingDirectory, "store_root", run.DCMSRoot)
	run.Trace.Exec(d.execRecord(cmd))
	run.Trace.Note(fmt.Sprintf("harness process supervisor pid %d", process.Cmd.Process.Pid))
	// argv omits the stdin prompt, so record it as the first input frame.
	run.Trace.StreamLine(turntrace.TraceIn, run.Prompt)

	go d.readStderr(errR)
	go d.read(outR, func() (int, error) { <-process.Done; return process.ExitCode, process.Err })
	return nil
}

// argv includes the MCP credential; the trace must scrub it centrally (codex_mcp.go).
func (d *CodexDriver) execRecord(cmd *exec.Cmd) turntrace.TraceExec {
	path, version := turntrace.BinaryVersion(d.Binary)
	return turntrace.TraceExec{
		Binary: d.Binary, Path: path, Version: version,
		Argv: cmd.Args, Env: turntrace.AddedEnv(cmd.Env), Dir: cmd.Dir, PID: d.Process.Pid,
	}
}

func notStartedCodex(err error) error {
	return fmt.Errorf("The Codex process could not be started: %w", err)
}

func (d *CodexDriver) Events() <-chan harnessapi.HarnessEvent { return d.EventStream }

// exec has no approval channel and never emits harnessAsk.
func (d *CodexDriver) Answer(string, harnessapi.AskDecision) error {
	return errors.New("Codex asks nothing, so there is nothing to answer")
}

// stdin closes after the prompt; exec has no mid-turn input channel.
func (d *CodexDriver) Say(string) error {
	return errors.New("Codex cannot be told anything mid-turn; wait for the reply and send it after")
}

// The reader emits harnessDone only after the supervisor has reaped all descendants.
func (d *CodexDriver) Stop() {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.stopped = true
	if d.container != nil {
		d.container.Stop()
	}
	if d.Process != nil {
		harnessapi.LogClaudeWS.Info("process stop requested",
			"harness", harnessapi.HarnessCodex, "conversation", d.run.Conversation, "turn", d.run.Turn,
			"pid", d.Process.Pid)
		d.Process.Stop()
	}
}

// stderr mixes progress and failures, so it must not emit harnessFailure for every line.
func (d *CodexDriver) readStderr(errR *os.File) {
	defer close(d.errDone)
	defer errR.Close()
	scanner := bufio.NewScanner(errR)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		harnessapi.LogClaudeWS.Debug("codex stderr",
			"conversation", d.run.Conversation, "turn", d.run.Turn, "line", line)
		// Trace all stderr; the in-memory tail is only for the failure message.
		d.run.Trace.StderrLine(line)
		d.errMu.Lock()
		d.stderr = append(d.stderr, line)
		if len(d.stderr) > maxCodexStderrLines {
			d.stderr = d.stderr[len(d.stderr)-maxCodexStderrLines:]
		}
		d.errMu.Unlock()
	}
}

func (d *CodexDriver) lastStderr() string {
	d.errMu.Lock()
	defer d.errMu.Unlock()
	if len(d.stderr) == 0 {
		return ""
	}
	return d.stderr[len(d.stderr)-1]
}

// read emits exactly one harnessDone with the process exit code.
func (d *CodexDriver) read(outR *os.File, wait func() (int, error)) {
	defer close(d.EventStream)
	reader := bufio.NewReader(outR)
	said := false
	newSession := ""
	for {
		line, err := reader.ReadString('\n')
		if trimmed := strings.TrimSpace(line); trimmed != "" {
			// Trace lifecycle frames too; transcript blocks only retain item.completed.
			d.run.Activity.Signal()
			d.run.Trace.StreamLine(turntrace.TraceOut, trimmed)
			for _, event := range d.readEvent(trimmed) {
				if d.rollout != nil && event.Kind == harnessapi.EventSession &&
					event.SessionID != d.run.SessionID && event.SessionID != newSession {
					newSession = event.SessionID
					if err := d.rollout.remember(newSession); err != nil {
						d.logRolloutError(err)
					}
				}
				if event.Kind == harnessapi.EventFailure {
					said = true
				}
				d.EventStream <- event
			}
		}
		if err != nil {
			break
		}
	}
	outR.Close()

	// The supervisor reaps inherited pipe holders when the launcher exits.
	<-d.errDone
	exitCode, err := wait()
	if newSession != "" {
		if err := d.persistRolloutPath(newSession, d.rollout.home); err != nil {
			d.logRolloutError(err)
		}
	}
	if err != nil && !said {
		d.EventStream <- harnessapi.HarnessEvent{Kind: harnessapi.EventFailure, Message: err.Error()}
		said = true
	}
	// Use the last stderr diagnostic when a failed process emitted no protocol failure.
	if exitCode != 0 && !said {
		if last := d.lastStderr(); last != "" {
			d.EventStream <- harnessapi.HarnessEvent{Kind: harnessapi.EventFailure, Message: last}
		}
	}
	d.EventStream <- harnessapi.HarnessEvent{Kind: harnessapi.EventDone, ExitCode: exitCode, Terminal: d.terminal}
}

// Emit blocks only on item.completed: the port announces each block once, without revisions.
func (d *CodexDriver) readEvent(line string) []harnessapi.HarnessEvent {
	var event map[string]any
	if err := json.Unmarshal([]byte(line), &event); err != nil {
		harnessapi.LogClaudeWS.Warn("event parse failed",
			"harness", harnessapi.HarnessCodex, "conversation", d.run.Conversation, "error", err)
		return nil
	}
	switch protocol.AsString(event["type"]) {
	case "thread.started":
		// Persist the resume ID immediately; interrupted turns may never emit completion.
		if id := protocol.AsString(event["thread_id"]); id != "" {
			return []harnessapi.HarnessEvent{{Kind: harnessapi.EventSession, SessionID: id}}
		}
	case "item.completed":
		item, _ := event["item"].(map[string]any)
		if block, ok := codexBlock(item); ok {
			// No MessageID: item IDs restart each turn, and exec cannot resume at an item.
			return []harnessapi.HarnessEvent{{Kind: harnessapi.EventBlock, Block: block}}
		}
	case "turn.failed":
		d.terminal = harnessapi.TerminalFailed
		if failure, ok := event["error"].(map[string]any); ok {
			if message := protocol.AsString(failure["message"]); message != "" {
				return []harnessapi.HarnessEvent{{Kind: harnessapi.EventFailure, Message: message}}
			}
		}
		return []harnessapi.HarnessEvent{{Kind: harnessapi.EventFailure, Message: "The Codex turn failed."}}
	case "error":
		// Reconnection errors may be nonfatal; only harnessDone ends the turn.
		if d.terminal != "" {
			return nil // Keep the terminal diagnostic through shutdown.
		}
		if message := protocol.AsString(event["message"]); message != "" {
			return []harnessapi.HarnessEvent{{Kind: harnessapi.EventFailure, Message: message}}
		}
		return []harnessapi.HarnessEvent{{Kind: harnessapi.EventFailure, Message: line}}
	case "turn.completed":
		// Usage can arrive before process cleanup.
		if usage, ok := ReadCodexUsage(event["usage"], protocol.FirstOf(event, "cost", "total_cost_usd")); ok {
			return []harnessapi.HarnessEvent{{Kind: harnessapi.EventUsage, Usage: usage}}
		}
	case "turn.started", "item.started", "item.updated":
	}
	return nil
}

func codexBlock(item map[string]any) (harnessapi.TurnBlock, bool) {
	switch protocol.AsString(item["type"]) {
	case "agent_message":
		return harnessapi.TurnBlock{
			Kind:  harnessapi.BlockKindText,
			Text:  protocol.AsString(item["text"]),
			Phase: protocol.AsString(item["phase"]),
		}, true
	case "reasoning":
		// Keep empty reasoning blocks to preserve their position in the turn.
		return harnessapi.TurnBlock{Kind: harnessapi.BlockKindThinking, Text: protocol.AsString(item["text"])}, true
	case "command_execution":
		return codexToolBlock(item, "Shell", protocol.AsString(item["command"])), true
	case "file_change":
		return codexToolBlock(item, "ApplyPatch", codexChanges(item["changes"])), true
	case "mcp_tool_call":
		// Use the same MCP tool names as Claude so transcripts render consistently.
		name := "mcp__" + protocol.OrDefault(protocol.AsString(item["server"]), "server") +
			"__" + protocol.OrDefault(protocol.AsString(item["tool"]), "tool")
		return codexToolBlock(item, name, protocol.PermissionInputSummary(item["arguments"])), true
	case "web_search":
		return codexToolBlock(item, "WebSearch", protocol.AsString(item["query"])), true
	case "todo_list":
		return codexToolBlock(item, "TodoList", protocol.PermissionInputSummary(item["items"])), true
	}
	return harnessapi.TurnBlock{}, false
}

func codexToolBlock(item map[string]any, name, detail string) harnessapi.TurnBlock {
	block := harnessapi.TurnBlock{
		Kind:      harnessapi.BlockKindToolUse,
		Name:      name,
		Input:     harnessapi.SummarizeToolInput(detail),
		Detail:    protocol.CutRunes(detail, protocol.MaxPermissionInputChars),
		ToolUseID: protocol.AsString(item["id"]),
	}
	if result, isError, exitCode, durationMs, ok := harnessapi.ToolOutcome(item); ok {
		block.Result, block.IsError = result, isError
		block.ExitCode, block.DurationMs = exitCode, durationMs
	}
	return block
}

// Sort paths for deterministic rendering of identical patches.
func codexChanges(raw any) string {
	changes, ok := raw.(map[string]any)
	if !ok {
		return protocol.PermissionInputSummary(raw)
	}
	paths := make([]string, 0, len(changes))
	for path := range changes {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	lines := make([]string, 0, len(paths))
	for _, path := range paths {
		kind := protocol.AsString(changes[path])
		if nested, ok := changes[path].(map[string]any); ok {
			kind = protocol.AsString(nested["type"])
		}
		lines = append(lines, strings.TrimSpace(protocol.OrDefault(kind, "change")+" "+path))
	}
	return strings.Join(lines, "\n")
}
