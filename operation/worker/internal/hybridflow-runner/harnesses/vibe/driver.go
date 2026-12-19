package vibe

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"

	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	turntrace "kiao/worker/internal/hybridflow-runner/conversations/trace"
	api "kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/harnesses/prompt"
)

type driver struct {
	cfg    *runnerconfig.Config
	events chan api.HarnessEvent
	run    api.HarnessRun
	vibeProcess
	writeMu sync.Mutex
	mu      sync.Mutex
	stopped bool
	pending map[string]permission

	// Only the reader goroutine advances the session and its ordered blocks.
	next                 int
	session              string
	reply                reply
	replayUser, forkUser string
}

func (d *driver) Events() <-chan api.HarnessEvent { return d.events }

func (d *driver) Say(string) error {
	return errors.New("Wait for the Mistral Vibe turn to finish before sending another message.")
}

func (d *driver) Stop() {
	d.mu.Lock()
	d.stopped = true
	proc := d.proc
	d.mu.Unlock()
	if proc != nil {
		proc.Stop()
	}
}

func (d *driver) Spawn(run api.HarnessRun) error {
	if run.RequiresContainer() {
		return errors.New("Mistral Vibe requires an isolated harness driver for a container profile.")
	}
	if run.PermissionMode == runnerconfig.PermissionModeBypass {
		if !run.AllowBypass || !d.cfg.BypassEnabled {
			return errors.New("Bypass permissions is disabled on this worker.")
		}
	} else if !runnerconfig.AsksBeforeTools(run.PermissionMode) {
		return errors.New("Choose a permission mode supported by Mistral Vibe.")
	}
	servers, err := mcpServers(run.MCPConfig, run.MCPToken)
	if err != nil {
		return err
	}
	home, err := stageHome(d.cfg, run)
	if err != nil {
		return err
	}
	if err := d.start(run, home.dir); err != nil {
		os.RemoveAll(home.dir)
		return fmt.Errorf("Mistral Vibe could not start. Check the vibe-acp installation. %w", err)
	}
	go d.work(home, servers)
	return nil
}

func (d *driver) start(run api.HarnessRun, home string) error {
	cmd := exec.Command(Binary)
	cmd.Dir = run.WorkingDirectory
	child, err := startVibe(context.Background(), cmd, home)
	if err != nil {
		return err
	}
	run.Trace.Exec(turntrace.TraceExec{Binary: Binary, Path: cmd.Path, Argv: cmd.Args, Dir: cmd.Dir, PID: child.proc.Pid})
	d.mu.Lock()
	d.run, d.vibeProcess = run, child
	stopped := d.stopped
	d.mu.Unlock()
	if stopped {
		child.proc.Stop()
	}
	return nil
}

func (d *driver) work(home *turnHome, servers []map[string]any) {
	defer close(d.events)
	// Set a bound on setup, never on model work or a pending human decision.
	timeout := time.AfterFunc(time.Minute, d.proc.Stop)
	err := d.open(servers)
	if !timeout.Stop() {
		err = errors.New("Mistral Vibe timed out while opening the session. Check the provider and MCP servers and try again.")
	}
	if err == nil {
		err = d.prompt()
	}
	d.flush()
	d.mu.Lock()
	d.pending = nil
	d.mu.Unlock()
	d.stdin.Close()
	if err != nil {
		d.proc.Stop()
	}
	select {
	case <-d.proc.Done:
	case <-time.After(3 * time.Second):
		d.proc.Stop()
		<-d.proc.Done
	}
	d.output.Close()
	home.close()
	d.mu.Lock()
	stopped := d.stopped
	d.mu.Unlock()
	done := api.HarnessEvent{Kind: api.EventDone, Terminal: "completed"}
	switch {
	case stopped:
		done.ExitCode, done.Terminal = -1, "cancelled"
	case err != nil:
		done.ExitCode, done.Terminal = 1, "failed"
		if d.run.SessionID != "" && d.session == "" && !errors.Is(err, errSessionNotFound) {
			done.Terminal = api.TerminalResumePending
		}
		d.events <- api.HarnessEvent{Kind: api.EventFailure, Message: err.Error(), AuthRequired: errors.Is(err, errAuth)}
	}
	d.events <- done
}

func (d *driver) open(servers []map[string]any) error {
	hello, err := d.call("initialize", map[string]any{
		"protocolVersion": 1, "clientInfo": map[string]string{"name": "kiao", "version": "1"},
		"clientCapabilities": map[string]any{},
	})
	if err != nil {
		return err
	}
	if hello.ProtocolVersion != 1 {
		return errors.New("Mistral Vibe requires a compatible ACP installation. Install it in Extensions and Components.")
	}
	run := d.run
	params := map[string]any{"cwd": run.WorkingDirectory, "mcpServers": servers}
	if run.DCMSRoot != "" && run.DCMSRoot != run.WorkingDirectory {
		params["additionalDirectories"] = []string{run.DCMSRoot}
	}
	method := "session/new"
	if run.SessionID != "" {
		method = "session/resume"
		if run.ForkSession && run.ResumeAt != "" {
			method = "session/load"
		}
		params["sessionId"] = run.SessionID
	}
	result, err := d.call(method, params)
	if err != nil {
		return err
	}
	if run.ForkSession {
		if run.ResumeAt != "" {
			if d.forkUser == "" {
				return errors.New("Mistral Vibe could not find the selected reply. Choose a different point to fork.")
			}
			params["_meta"] = map[string]string{"messageId": d.forkUser}
		}
		result, err = d.call("session/fork", params)
		if err != nil {
			return err
		}
	}
	session := result.SessionID
	if run.SessionID != "" && !run.ForkSession {
		session = run.SessionID
	}
	if session == "" || run.ForkSession && session == run.SessionID {
		return errors.New("Mistral Vibe did not open a new session.")
	}
	d.session = session
	d.events <- api.HarnessEvent{Kind: api.EventSession, SessionID: d.session}

	mode := "ask"
	if run.PermissionMode == runnerconfig.PermissionModeBypass {
		mode = "auto-approve"
	}
	effort := run.Effort
	if effort == "default" {
		effort = ""
	}
	for _, setting := range []struct{ id, value string }{{"model", run.Model}, {"thinking", effort}, {"mode", mode}} {
		current := result.option(setting.id)
		if setting.id == "thinking" {
			// Setting an unlisted level can add it to ACP's reply even when
			// the provider rejects it. Check the active model before setting it.
			if setting.value != "" && len(current.Options) > 0 && !current.offered(setting.value) {
				return errUnsupportedEffort
			}
			if !run.Thinking && current.offered("off") {
				setting.value = "off"
			}
		}
		if setting.value == "" || current.Value == setting.value {
			continue
		}
		result, err = d.call("session/set_config_option", map[string]any{"sessionId": d.session, "configId": setting.id, "value": setting.value})
		if err != nil {
			return err
		}
		if result.option(setting.id).Value != setting.value {
			return fmt.Errorf("Mistral Vibe did not apply the selected %s. Check the model and permission settings.", setting.id)
		}
	}
	return nil
}

func (d *driver) prompt() error {
	text := d.run.Prompt
	if d.run.Compact || strings.TrimSpace(d.run.Prompt) == prompt.ChainRunCompactCommand {
		text = prompt.ChainRunCompactCommand
	}
	content := []any{map[string]string{"type": "text", "text": text}}
	for _, image := range d.run.Images {
		content = append(content, image)
	}
	result, err := d.call("session/prompt", map[string]any{"sessionId": d.session, "prompt": content})
	d.flush()
	if err != nil {
		return err
	}
	if u := result.Usage; u != nil {
		d.events <- api.HarnessEvent{Kind: api.EventUsage, Usage: &api.TurnUsage{
			Scope: api.UsageScopeTurn, InputTokens: u.InputTokens, OutputTokens: u.OutputTokens, CacheReadTokens: u.CachedReadTokens,
		}}
	}
	if result.StopReason != "end_turn" {
		return fmt.Errorf("Mistral Vibe stopped before completing the turn (%s).", result.StopReason)
	}
	return nil
}

func (d *driver) send(msg map[string]any) error {
	d.writeMu.Lock()
	defer d.writeMu.Unlock()
	msg["jsonrpc"] = "2.0"
	return json.NewEncoder(d.stdin).Encode(msg)
}
