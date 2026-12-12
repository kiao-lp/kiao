package native

import (
	"encoding/json"
	"errors"
	"os"

	coreconfig "kiao/worker/internal/core/config"
	"kiao/worker/internal/core/logging"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	api "kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/harnesses/claude"
	"kiao/worker/internal/hybridflow-runner/harnesses/isolated"
	"kiao/worker/internal/hybridflow-runner/harnesses/muse"
	"kiao/worker/internal/hybridflow-runner/harnesses/pi"
)

func RunHelper() bool {
	if len(os.Args) != 3 || os.Args[1] != isolated.HelperCommand {
		return false
	}
	logging.LogToStderr()
	if err := run(os.Args[2]); err != nil {
		out := json.NewEncoder(os.Stdout)
		_ = out.Encode(api.HarnessEvent{Kind: api.EventFailure, Message: err.Error()})
		_ = out.Encode(api.HarnessEvent{Kind: api.EventDone, ExitCode: 1})
	}
	return true
}

func run(harness string) error {
	input := json.NewDecoder(os.Stdin)
	var t isolated.Turn
	if input.Decode(&t) != nil {
		return errors.New("invalid container turn")
	}
	cwd, err := os.Getwd()
	if err != nil {
		return err
	}
	// This volume is private to (conversation, harness, profile revision).
	const home = "/var/tmp/home"
	if err = os.MkdirAll(home, 0700); err != nil {
		return err
	}
	if err = os.Setenv("HOME", home); err != nil {
		return err
	}
	cfg := &runnerconfig.Config{Config: &coreconfig.Config{StatePath: "/var/tmp/kiao", DCMSRoot: t.DCMSRoot}, BypassEnabled: t.AllowBypass, ClaudeSettingSources: "user"}
	r := api.HarnessRun{Conversation: t.Conversation, Turn: t.Turn, WorkingDirectory: cwd, DCMSRoot: t.DCMSRoot,
		Prompt: t.Prompt, Instructions: t.Instructions, Model: t.Model, ProfileID: t.ProfileID, Effort: t.Effort, PermissionMode: t.PermissionMode,
		SessionID: t.SessionID, ResumeAt: t.ResumeAt, Thinking: t.Thinking, AllowBypass: t.AllowBypass, Compact: t.Compact, ForkSession: t.ForkSession, Images: t.Images}
	var h api.Harness
	switch harness {
	case api.HarnessClaude:
		h = claude.NewClaudeHarness(cfg)
	case api.HarnessMuse:
		h = muse.NewMuseHarness(cfg)
	case api.HarnessPi:
		// The pinned image supplies its own public model catalogue and binary.
		profiles := pi.NewPiProfiles(&runnerconfig.Config{Config: &coreconfig.Config{StatePath: "/etc/kiao"}})
		r.Pi, err = profiles.ResolveProfile(r.ProfileID, r.Model, r.Effort)
		if err != nil {
			return err
		}
		h = pi.NewPiHarness(cfg, profiles)
	default:
		return errors.New("unsupported isolated harness")
	}
	r.MCPConfig, err = h.(api.HarnessMCP).RenderMCP(t.Servers)
	if err != nil {
		return err
	}
	d := h.Driver()
	if err = d.Spawn(r); err != nil {
		return err
	}
	go func() {
		for {
			var cmd isolated.Control
			if input.Decode(&cmd) != nil {
				d.Stop()
				return
			}
			switch cmd.Action {
			case "say":
				_ = d.Say(cmd.Text)
			case "answer":
				_ = d.Answer(cmd.ID, cmd.Decision)
			}
		}
	}()
	out := json.NewEncoder(os.Stdout)
	for event := range d.Events() {
		if err = out.Encode(event); err != nil {
			d.Stop()
			return err
		}
	}
	return nil
}
