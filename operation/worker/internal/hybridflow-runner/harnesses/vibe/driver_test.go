package vibe

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	coreconfig "kiao/worker/internal/core/config"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/core/equipment"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	api "kiao/worker/internal/hybridflow-runner/harnesses"
)

func fixture(t *testing.T) (*Harness, api.HarnessRun) {
	t.Helper()
	home, work := t.TempDir(), t.TempDir()
	bin, err := filepath.Abs("testdata")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
	t.Setenv("VIBE_HOME", home)
	t.Setenv("MISTRAL_API_KEY", "ignored")
	t.Setenv("VIBE_AUTH_MECHANISM", "api_key")
	t.Setenv("TMPDIR", t.TempDir())
	t.Setenv("KIAO_TEST_VIBE_LOG", filepath.Join(home, "requests.jsonl"))
	cfg := &runnerconfig.Config{Config: &coreconfig.Config{StatePath: t.TempDir()}}
	return New(cfg), api.HarnessRun{WorkingDirectory: work, DCMSRoot: work, Prompt: "Hello", PermissionMode: "manual", Thinking: true, Effort: "low"}
}

func runFixture(t *testing.T, h *Harness, run api.HarnessRun, visit func(api.HarnessDriver, api.HarnessEvent)) api.HarnessEvent {
	t.Helper()
	d := h.Driver()
	if err := d.Spawn(run); err != nil {
		t.Fatal(err)
	}
	defer d.Stop()
	timeout := time.NewTimer(10 * time.Second)
	defer timeout.Stop()
	var done api.HarnessEvent
	for {
		select {
		case <-timeout.C:
			t.Fatal("ACP timed out")
		case event, ok := <-d.Events():
			if !ok {
				if done.Kind != api.EventDone {
					t.Fatal("missing terminal event")
				}
				parent := os.TempDir()
				if h.cfg.Native != nil {
					parent = h.cfg.Native.Directory()
				}
				if left, _ := filepath.Glob(filepath.Join(parent, "kiao-vibe-turn-*")); len(left) != 0 {
					t.Errorf("temporary configuration remained: %v", left)
				}
				return done
			}
			if done.Kind == api.EventDone {
				t.Fatal("unexpected event after done")
			}
			if event.Kind == api.EventDone {
				done = event
			}
			visit(d, event)
		}
	}
}

func TestToolApproval(t *testing.T) {
	for _, answer := range []string{"approved once", "denied"} {
		t.Run(answer, func(t *testing.T) {
			h, run := fixture(t)
			run.Prompt = "request approval"
			allow := answer == "approved once"
			var tool, ask, result, reply, usage bool
			done := runFixture(t, h, run, func(d api.HarnessDriver, e api.HarnessEvent) {
				switch e.Kind {
				case api.EventBlock:
					if e.Block.Kind == api.BlockKindToolUse {
						tool = e.Block.Name == "write_file" && e.Block.ToolUseID == "t1"
					} else {
						reply = result && e.MessageID == "m1" && e.Block.Text == "Vibe "+answer
					}
				case api.EventAsk:
					ask = tool && e.Ask.Tool == "write_file" && strings.Contains(e.Ask.InputSummary, "notes.txt")
					if err := d.Answer(e.Ask.ID, api.AskDecision{Allow: allow}); err != nil {
						t.Error(err)
					}
					if d.Answer(e.Ask.ID, api.AskDecision{}) == nil {
						t.Error("answered the same request twice")
					}
				case api.EventToolResult:
					result = ask && e.ToolUseID == "t1" && e.ToolIsError != allow
				case api.EventUsage:
					usage = e.Usage.InputTokens == 11 && e.Usage.OutputTokens == 7 && e.Usage.CacheReadTokens == 3 && e.Usage.Scope == api.UsageScopeTurn
				case api.EventFailure:
					t.Error(e.Message)
				}
			})
			if !reply || !usage || done.ExitCode != 0 {
				t.Fatalf("tool=%v ask=%v result=%v reply=%v usage=%v exit=%d", tool, ask, result, reply, usage, done.ExitCode)
			}
		})
	}
}

func TestDeclineUnsupportedElicitation(t *testing.T) {
	h, run := fixture(t)
	run.Prompt = "ask a question"
	var reply string
	done := runFixture(t, h, run, func(d api.HarnessDriver, e api.HarnessEvent) {
		switch e.Kind {
		case api.EventAsk:
			t.Error("elicitation must never request tool approval")
			d.Stop()
		case api.EventBlock:
			reply += e.Block.Text
		case api.EventFailure:
			t.Error(e.Message)
		}
	})
	if done.ExitCode != 0 || reply != "Vibe decline" {
		t.Fatalf("reply=%q exit=%d", reply, done.ExitCode)
	}
}

func TestStopAndAuthentication(t *testing.T) {
	h, run := fixture(t)
	run.Prompt = "wait for stop"
	done := runFixture(t, h, run, func(d api.HarnessDriver, e api.HarnessEvent) {
		if e.Kind == api.EventSession {
			if d.Say("extra") == nil {
				t.Error("unexpected mid-turn input")
			}
			d.Stop()
			d.Stop()
		}
		if e.Kind == api.EventFailure {
			t.Error(e.Message)
		}
	})
	if done.Terminal != "cancelled" || done.ExitCode == 0 {
		t.Errorf("unexpected stop %+v", done)
	}
	run.Prompt = "fail authentication"
	var failure api.HarnessEvent
	done = runFixture(t, h, run, func(_ api.HarnessDriver, e api.HarnessEvent) {
		if e.Kind == api.EventFailure {
			failure = e
		}
	})
	if done.ExitCode == 0 || !failure.AuthRequired || strings.Contains(failure.Message, "secret") || !strings.Contains(failure.Message, "browser") {
		t.Errorf("bad auth failure %+v", failure)
	}
}

func TestCheckEffortBeforeSettingIt(t *testing.T) {
	h, run := fixture(t)
	run.Effort = "max"
	run.SessionID = "previous"
	var message string
	done := runFixture(t, h, run, func(_ api.HarnessDriver, e api.HarnessEvent) {
		if e.Kind == api.EventFailure {
			message = e.Message
		}
	})
	log, err := os.ReadFile(os.Getenv("KIAO_TEST_VIBE_LOG"))
	if err != nil || done.ExitCode == 0 || !strings.Contains(message, "reasoning effort") ||
		strings.Contains(string(log), "session/set_config_option") || strings.Contains(string(log), "session/prompt") {
		t.Fatalf("expected refusal before configuring or prompting, got %+v, %q (%v)", done, message, err)
	}
	// Changing the model changes the ACP thinking options.
	run.Model = "custom"
	done = runFixture(t, h, run, func(_ api.HarnessDriver, e api.HarnessEvent) {
		if e.Kind == api.EventFailure {
			t.Error(e.Message)
		}
	})
	log, err = os.ReadFile(os.Getenv("KIAO_TEST_VIBE_LOG"))
	if err != nil || done.ExitCode != 0 || !strings.Contains(string(log), `"value":"max"`) {
		t.Fatalf("custom model did not receive its supported level (%v)", err)
	}
}

func TestProviderEffortRefusalIsActionableAndPrivate(t *testing.T) {
	h, run := fixture(t)
	run.Prompt, run.Effort = "provider rejects effort", "high"
	var message string
	done := runFixture(t, h, run, func(_ api.HarnessDriver, e api.HarnessEvent) {
		if e.Kind == api.EventFailure {
			message = e.Message
		}
	})
	if done.ExitCode == 0 || !strings.Contains(message, "reasoning effort") || strings.Contains(message, "secret") {
		t.Fatalf("unexpected provider refusal %q", message)
	}
	if err := rpcError("session/prompt", -32603, "secret unrelated failure"); !strings.Contains(err.Error(), "-32603") || strings.Contains(err.Error(), "secret") {
		t.Errorf("misclassified internal error %q", err)
	}
}

func TestInlineMistralProviderUsesBrowserSession(t *testing.T) {
	home := t.TempDir()
	t.Setenv("VIBE_HOME", home)
	config := `providers = [{ name = "mistral", api_key_env_var = "CUSTOM_TOKEN", credential_command = ["fetch-key"] }]`
	if err := os.WriteFile(filepath.Join(home, "config.toml"), []byte(config), 0600); err != nil {
		t.Fatal(err)
	}
	conf, err := settings()
	if err != nil {
		t.Fatal(err)
	}
	provider := conf["providers"].([]map[string]any)[0]
	if provider["api_key_env_var"] != "MISTRAL_API_KEY" || provider["credential_command"] != nil {
		t.Fatal("Mistral provider does not use the CLI's OIDC configuration")
	}
}

func TestModelAndServerBindings(t *testing.T) {
	h, run := fixture(t)
	config := `active_model = "local"
[[models]]
alias = "local"
name = "test"
provider = "custom"
thinking_levels = ["low", "high"]
thinking = "low"
[[providers]]
name = "custom"
api_base = "http://localhost:8000/v1"
api_key_env_var = "CUSTOM_TOKEN"
credential_command = ["fetch-key"]
extra_headers = { Authorization = "Bearer configured-key" }
env_http_headers = { Authorization = "AUTHORIZE" }
[[mcp_servers]]
name = "unrequested"
`
	file := filepath.Join(runnerconfig.VibeSourceHome(), "config.toml")
	if err := os.WriteFile(filepath.Join(runnerconfig.VibeSourceHome(), ".env"), []byte("MISTRAL_API_KEY=file-key"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(config), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("KIAO_TEST_VIBE_LOCAL_VIEW", `{
		"activeModel":{"alias":"local"},
		"models":[
			{"alias":"local","name":"test","source":"local","thinking":"low","thinkingLevels":["low","high"]},
			{"alias":"mistral-large-4-0","name":"mistral-large-4-0","source":"local","thinking":"high","thinkingLevels":["low","medium","high"]}
		]
	}`)
	t.Setenv("KIAO_TEST_VIBE_MODEL_SETTINGS", `{"active_model":"local","providers":[{
		"name":"custom","api_base":"http://localhost:8000/v1","api_key_env_var":""
	}]}`)
	opts := h.Options()
	if opts.DefaultModel != "local" || opts.DefaultEffort != "low" || len(opts.Models) != 2 {
		t.Fatalf("model options %+v", opts)
	}
	run.Model = "local"
	run.Instructions = "Agent instructions"
	run.Images = []api.HarnessImage{{Type: "image", MimeType: "image/png", Data: "AA=="}}
	servers := []equipment.MCPServer{
		{Name: "callback", Command: "node", Args: []string{"server.js"}, Env: map[string]string{"TOKEN": "${KIAO_MCP_TURN_TOKEN}"}},
		{Name: "remote", Type: equipment.MCPHTTP, URL: "http://127.0.0.1", Headers: map[string]string{"Authorization": "Bearer ${env:FIXTURE_API_KEY}"}},
	}
	var err error
	run.MCPConfig, err = h.RenderMCP(servers)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("FIXTURE_API_KEY", "")
	if h.Driver().Spawn(run) == nil {
		t.Fatal("accepted a missing MCP credential")
	}
	t.Setenv("FIXTURE_API_KEY", "fixture-key")
	run.MCPToken = "turn-token"
	home, err := stageHome(h.cfg, run)
	if err != nil {
		t.Fatal(err)
	}
	instructions, _ := os.ReadFile(filepath.Join(home.dir, "AGENTS.md"))
	settings, _ := os.ReadFile(filepath.Join(home.dir, "config.toml"))
	if !strings.Contains(string(instructions), run.Instructions) || strings.Contains(string(settings), "unrequested") {
		t.Error("invalid per-turn configuration")
	}
	for _, key := range []string{"CUSTOM_TOKEN", "fetch-key", "configured-key", "AUTHORIZE"} {
		if strings.Contains(string(settings), key) {
			t.Error("copied a provider credential into the turn")
		}
	}
	if err = os.RemoveAll(home.dir); err != nil {
		t.Fatal(err)
	}
	done := runFixture(t, h, run, func(_ api.HarnessDriver, e api.HarnessEvent) {
		if e.Kind == api.EventFailure {
			t.Error(e.Message)
		}
	})
	if done.ExitCode != 0 {
		t.Fatal(done.ExitCode)
	}
	log, err := os.ReadFile(os.Getenv("KIAO_TEST_VIBE_LOG"))
	if err != nil {
		t.Fatal(err)
	}
	for _, part := range []string{"turn-token", "Bearer fixture-key", `"mimeType":"image/png"`, `"value":"ask"`, `"value":"low"`} {
		if !strings.Contains(string(log), part) {
			t.Errorf("missing %q in ACP commands", part)
		}
	}
	if strings.Contains(string(log), "Agent instructions") {
		t.Error("standing instructions were sent as user text")
	}
	if strings.Contains(string(log), "unrequested") || strings.Contains(run.MCPConfig, "turn-token") {
		t.Error("unexpected MCP bindings")
	}
	if after, _ := os.ReadFile(file); string(after) != config {
		t.Error("changed native settings")
	}
	run.PermissionMode, run.AllowBypass = "bypassPermissions", true
	if h.Driver().Spawn(run) == nil {
		t.Error("worker bypass gate ignored")
	}
}

func TestForkMatchesOnlyTheSelectedTurn(t *testing.T) {
	d := driver{run: api.HarnessRun{SessionID: "parent", ResumeAt: "reply1"}}
	for _, entry := range []string{"user1", "reply1", "user2", "reply2"} {
		kind := "agent_message_chunk"
		if strings.HasPrefix(entry, "user") {
			kind = "user_message_chunk"
		}
		frame, _ := json.Marshal(map[string]any{"sessionId": "parent", "update": map[string]string{"sessionUpdate": kind, "messageId": entry}})
		d.matchFork(frame)
	}
	if d.forkUser != "user1" {
		t.Errorf("wrong fork point %q", d.forkUser)
	}
}

func TestResumeFailure(t *testing.T) {
	h, run := fixture(t)
	for id, terminal := range map[string]string{"busy": api.TerminalResumePending, "gone": "failed"} {
		run.SessionID = id
		done := runFixture(t, h, run, func(_ api.HarnessDriver, e api.HarnessEvent) {
			if e.Kind == api.EventSession {
				t.Error("claimed a session that did not open")
			}
		})
		if done.Terminal != terminal || done.ExitCode == 0 {
			t.Errorf("session %s: terminal=%s exit=%d", id, done.Terminal, done.ExitCode)
		}
	}
}

func TestLateRefreshCannotRestoreAClearedSession(t *testing.T) {
	h := appServerFixture(t)
	vault := h.cfg.Credentials
	if err := vault.Put(runnerconfig.VibeCredential, fixtureSession(t)); err != nil {
		t.Fatal(err)
	}
	home, err := newTurnHome(h.cfg, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := vault.Put(runnerconfig.VibeCredential, credentials.Values{}); err != nil {
		t.Fatal(err)
	}
	rotated := strings.Replace(fixtureSession(t).Secret, "fixture-refresh", "late-refresh", 1)
	if err := os.WriteFile(filepath.Join(home.dir, runnerconfig.VibeTokensFile), []byte(rotated), 0600); err != nil {
		t.Fatal(err)
	}
	home.close()
	if vault.Values(runnerconfig.VibeCredential).Secret != "" {
		t.Fatal("turn restored a cleared browser session")
	}
}
