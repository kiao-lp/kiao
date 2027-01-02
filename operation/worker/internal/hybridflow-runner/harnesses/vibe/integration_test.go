package vibe

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"kiao/worker/internal/core/equipment"
	"kiao/worker/internal/core/process"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	api "kiao/worker/internal/hybridflow-runner/harnesses"
)

func TestMain(m *testing.M) {
	if process.RunHarnessProcessSupervisor() {
		return
	}
	os.Exit(m.Run())
}

// KIAO_TEST_VIBE=1 runs the installed CLI against a loopback model. The rest
// of this package runs without a Mistral account or a Vibe installation.
func TestInstalledVibe(t *testing.T) {
	if os.Getenv("KIAO_TEST_VIBE") != "1" {
		t.Skip("set KIAO_TEST_VIBE=1 with vibe-acp on PATH")
	}
	home, work := t.TempDir(), t.TempDir()
	t.Setenv("VIBE_HOME", home)
	t.Setenv("HOME", home)
	t.Setenv("MISTRAL_API_KEY", "ignored-test-key")
	t.Setenv("NO_PROXY", "127.0.0.1")
	t.Setenv("HTTP_PROXY", "http://127.0.0.1:1")
	t.Setenv("HTTPS_PROXY", "http://127.0.0.1:1")
	cfg := vibeConfig(t)
	cfg.BypassEnabled = true
	h := New(cfg)
	if err := cfg.Credentials.Put(runnerconfig.VibeCredential, fixtureSession(t)); err != nil {
		t.Fatal(err)
	}
	status, err := h.AuthStatus()
	if err != nil || !status.LoggedIn || status.AuthMethod != "cli_oidc" {
		t.Fatalf("installed Vibe did not recognize the stored browser session: %+v %v", status, err)
	}
	// The CLI marks its installed plugin cache read-only.
	t.Cleanup(func() {
		_ = filepath.WalkDir(cfg.StatePath, func(path string, entry os.DirEntry, err error) error {
			if err == nil && entry.IsDir() {
				return os.Chmod(path, 0700)
			}
			return err
		})
	})
	// ACP checks the token file on session/new for the default hosted model.
	// Opening a local model alone would miss an unreadable browser session.
	t.Run("open hosted session without sending a prompt", func(t *testing.T) {
		run := api.HarnessRun{WorkingDirectory: work}
		session, err := stageHome(cfg, run)
		if err != nil {
			t.Fatal(err)
		}
		defer session.close()
		d := &driver{events: make(chan api.HarnessEvent, 1)}
		if err := d.start(run, session.dir); err != nil {
			t.Fatal(err)
		}
		defer d.vibeProcess.close()
		timeout := time.AfterFunc(time.Minute, d.Stop)
		defer timeout.Stop()
		if err := d.open([]map[string]any{}); err != nil {
			t.Fatal(err)
		}
		// Read the model's options without setting a thinking level. Vibe
		// can add an unsupported level to its list when asked to set it.
		result, err := d.call("session/set_config_option", map[string]any{
			"sessionId": d.session, "configId": "mode", "value": "ask",
		})
		if err != nil {
			t.Fatal(err)
		}
		model, ok := api.FindHarnessOption(h.Options().Models, result.option("model").Value)
		thinking := result.option("thinking")
		if !ok || model.DefaultEffort != thinking.Value || len(model.Efforts) != len(thinking.Options) {
			t.Fatalf("worker model %+v differs from installed Vibe %+v", model, thinking)
		}
		for _, effort := range model.Efforts {
			if !thinking.offered(effort.Value) {
				t.Errorf("installed Vibe does not offer %q for %s", effort.Value, model.Value)
			}
		}
	})

	var requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Model    string
			Messages json.RawMessage
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil || body.Model != "test" || r.Header.Get("Authorization") != "" {
			t.Error("unexpected provider request or authentication")
			w.WriteHeader(400)
			return
		}
		history := string(body.Messages)
		// Vibe advertises MCP tools through search_tool_functions.
		turn := requests.Add(1) - 2
		if strings.Count(history, "Standing instructions") != 1 || turn > 1 && !strings.Contains(history, "Local reply 1") {
			t.Error("missing instructions or session history")
		}
		if turn == 3 && strings.Contains(history, "Local reply 2") {
			t.Error("fork kept history after the selected message")
		}
		switch turn {
		case -1:
			modelReply(w, "search_tool_functions", `{"mode":"best_match","query":"test callback"}`)
		case 0:
			if !strings.Contains(history, "mcp_test.test_callback") {
				t.Error("MCP tool was not discoverable")
			}
			modelReply(w, "write_file", `{"path":"notes.txt","content":"approved"}`)
		default:
			modelReply(w, "", fmt.Sprintf("Local reply %d", turn))
		}
	}))
	defer server.Close()
	config := fmt.Sprintf(`active_model = "test"
[[providers]]
name = "local"
api_base = "%s/v1"
api_key_env_var = ""
[models.test]
name = "test"
alias = "test"
provider = "local"
thinking_levels = ["low", "high"]
thinking = "low"
`, server.URL)
	if err := os.WriteFile(filepath.Join(home, "config.toml"), []byte(config), 0600); err != nil {
		t.Fatal(err)
	}
	opts := h.Options()
	if opts.DefaultModel != "test" || opts.DefaultEffort != "low" {
		t.Fatalf("bad defaults %+v", opts)
	}
	run := api.HarnessRun{WorkingDirectory: work, DCMSRoot: work, Prompt: "First message", Instructions: "Standing instructions", Model: "test", Thinking: true, Effort: "high", PermissionMode: "manual"}
	tool, err := filepath.Abs("testdata/model-tool.py")
	if err != nil {
		t.Fatal(err)
	}
	run.MCPToken = "test-callback"
	run.MCPConfig, err = h.RenderMCP([]equipment.MCPServer{{Name: "test", Command: "python3", Args: []string{tool}, Env: map[string]string{"KIAO_MCP_TURN_TOKEN": "${KIAO_MCP_TURN_TOKEN}"}}})
	if err != nil {
		t.Fatal(err)
	}
	var approvals int
	for i := 1; i <= 3; i++ {
		d := h.Driver()
		if err := d.Spawn(run); err != nil {
			t.Fatal(err)
		}
		var id, answer, anchor string
		var done, usage bool
		for event := range d.Events() {
			switch event.Kind {
			case api.EventSession:
				id = event.SessionID
			case api.EventBlock:
				answer += event.Block.Text
				anchor = event.MessageID
			case api.EventAsk:
				approvals++
				allow := event.Ask.Tool == "write_file" && strings.Contains(event.Ask.InputSummary, "notes.txt")
				if !allow {
					t.Errorf("unexpected tool request %+v", event.Ask)
				}
				if err := d.Answer(event.Ask.ID, api.AskDecision{Allow: allow}); err != nil {
					t.Error(err)
				}
			case api.EventUsage:
				factor := int64(1)
				if i == 1 {
					factor = 3
				}
				usage = event.Usage.InputTokens == 32*factor && event.Usage.OutputTokens == 12*factor
			case api.EventFailure:
				t.Error(event.Message)
			case api.EventDone:
				done = event.ExitCode == 0
			}
		}
		if !done || !usage || id == "" || anchor == "" || answer != fmt.Sprintf("Local reply %d", i) || i == 2 && id != run.SessionID || i == 3 && id == run.SessionID {
			t.Fatalf("turn %d: session=%q answer=%q anchor=%q done=%v usage=%v", i, id, answer, anchor, done, usage)
		}
		run.Prompt = "Next message"
		run.SessionID = id
		run.ForkSession = i == 2
		if i == 1 {
			run.ResumeAt = anchor
		}
		run.PermissionMode, run.AllowBypass = "bypassPermissions", true
	}
	data, err := os.ReadFile(filepath.Join(work, "notes.txt"))
	if err != nil || strings.TrimSpace(string(data)) != "approved" || approvals != 1 {
		t.Errorf("expected one approved edit: %q, %v, approvals=%d", data, err, approvals)
	}
}

func modelReply(w http.ResponseWriter, tool, text string) {
	w.Header().Set("Content-Type", "text/event-stream")
	delta := map[string]any{"role": "assistant"}
	finish := "stop"
	if tool == "" {
		delta["content"] = text
	} else {
		finish = "tool_calls"
		delta["tool_calls"] = []any{map[string]any{
			"index": 0, "id": "call-" + tool, "type": "function",
			"function": map[string]string{"name": tool, "arguments": text},
		}}
	}
	raw, _ := json.Marshal(delta)
	fmt.Fprintf(w, `data: {"id":"a","object":"chat.completion.chunk","created":1,"model":"test","choices":[{"index":0,"delta":%s,"finish_reason":null}]}

data: {"id":"a","object":"chat.completion.chunk","created":1,"model":"test","choices":[{"index":0,"delta":{},"finish_reason":"%s"}],"usage":{"prompt_tokens":32,"completion_tokens":12,"total_tokens":44}}

data: [DONE]

`, raw, finish)
}
