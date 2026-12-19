package runnerhttp

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/hybridflow-runner/boards"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	"kiao/worker/internal/hybridflow-runner/conversations"
	"kiao/worker/internal/hybridflow-runner/playback"
	"kiao/worker/internal/hybridflow-runner/turns"
)

func TestCodexTaskSessionResumesAfterWorkerRestart(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("the worker projects native credentials on Linux")
	}
	binary, err := exec.LookPath("codex")
	if err != nil {
		t.Skip("the native Codex CLI is required")
	}
	for _, tc := range []struct {
		name           string
		interruptIndex bool
		relocateDCMS   bool
	}{
		{name: "after the first turn"},
		{name: "before the index was corrected", interruptIndex: true},
		{name: "after moving the workspace", relocateDCMS: true},
	} {
		t.Run(tc.name, func(t *testing.T) { testCodexRestart(t, binary, tc.interruptIndex, tc.relocateDCMS) })
	}
}

func testCodexRestart(t *testing.T, binary string, interruptIndex, relocateDCMS bool) {
	const firstPrompt = "Remember the marker frost-392."
	const nextPrompt = "What marker did I ask you to remember?"
	requests := make(chan string, 4)
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct{ Input json.RawMessage }
		if r.URL.Path != "/v1/responses" || json.NewDecoder(r.Body).Decode(&request) != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		select {
		case requests <- string(request.Input):
		default:
			t.Error("the fixture received an extra inference request")
		}
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, `data: {"type":"response.created","response":{"id":"resp_fixture","status":"in_progress"}}

data: {"type":"response.output_item.done","output_index":0,"item":{"type":"message","id":"msg_fixture","role":"assistant","status":"completed","content":[{"type":"output_text","text":"fixture reply"}]}}

data: {"type":"response.completed","response":{"id":"resp_fixture","status":"completed","usage":{"input_tokens":10,"output_tokens":5,"total_tokens":15}}}

`)
	}))
	t.Cleanup(provider.Close)

	fixture := t.TempDir()
	source := filepath.Join(fixture, "codex")
	t.Setenv("HOME", fixture)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(fixture, "config"))
	t.Setenv("KIAO_WORKER_NATIVE_CREDENTIALS", "")
	t.Setenv("KIAO_WORKER_CREDENTIALS_RUNTIME_PATH", "")
	t.Setenv("CODEX_HOME", source)
	t.Setenv("CODEX_SQLITE_HOME", "")
	t.Setenv("CODEX_API_KEY", "")
	t.Setenv("OPENAI_API_KEY", "")
	t.Setenv("NO_PROXY", "127.0.0.1")
	t.Setenv("no_proxy", "127.0.0.1")
	mustWrite(t, filepath.Join(source, "config.toml"), fmt.Sprintf(`model = "gpt-5.1-codex"
model_provider = "fixture"
web_search = "disabled"
[features]
plugins = false
[model_providers.fixture]
name = "Fixture"
base_url = %q
wire_api = "responses"
supports_websockets = false
request_max_retries = 0
stream_max_retries = 0
`, provider.URL+"/v1"))
	if interruptIndex {
		// A completed rollout can survive even when the worker's indexing step is interrupted.
		t.Setenv("KIAO_TEST_REAL_CODEX", binary)
		t.Setenv("KIAO_TEST_INTERRUPT_CODEX_INDEX", "1")
		binary = filepath.Join(fixture, "codex-wrapper")
		if err := os.WriteFile(binary, []byte(`#!/bin/sh
if [ "$KIAO_TEST_INTERRUPT_CODEX_INDEX" = 1 ]; then
    for arg do
        if [ "$arg" = app-server ]; then exit 1; fi
    done
fi
exec "$KIAO_TEST_REAL_CODEX" "$@"
`), 0o700); err != nil {
			t.Fatal(err)
		}
	}

	rt := newRunnerTest(t, `{}`)
	rt.cfg.ClaudeDisabled, rt.cfg.MuseDisabled, rt.cfg.VibeDisabled = true, true, true
	var err error
	rt.cfg.Credentials, err = credentials.Open(rt.root, filepath.Join(fixture, "vault"), "")
	if err != nil {
		t.Fatal(err)
	}
	if err := rt.cfg.Credentials.Put("CODEX_TOKEN", credentials.Values{Secret: "fixture-key"}); err != nil {
		t.Fatal(err)
	}
	var native *runnerconfig.NativeCredentials
	closeNative := func() {
		if native != nil {
			native.Close()
			native = nil
		}
	}
	t.Cleanup(closeNative)
	startNative := func() string {
		t.Helper()
		native, err = rt.cfg.StartNativeCredentials()
		if err != nil {
			t.Fatal(err)
		}
		projected := os.Getenv("CODEX_HOME")
		if !strings.Contains(mustRead(t, filepath.Join(projected, "auth.json")), "fixture-key") {
			t.Fatal("Codex did not receive its memory-backed credential")
		}
		if _, err := os.Stat(filepath.Join(source, "auth.json")); !os.IsNotExist(err) {
			t.Fatalf("the durable Codex home contains a credential: %v", err)
		}
		return projected
	}
	firstHome := startNative()
	rt.hub.Harnesses.Set("codex", codexHarnessAt(rt.cfg, binary))
	task := boards.FlowNode{ID: "review", Type: "ai", Settings: boards.FlowNodeSettings{Permission: "bypassPermissions"}}
	chain := &playback.ChainRun{Id: "codex-restart", Handle: "major", Owner: access.AnonymousIdentity}
	chat, err := rt.runner.ConversationFor(chain, task, playback.PlayAgent{Harness: "codex"}, "Review")
	if err != nil {
		t.Fatal(err)
	}
	run := func(prompt string) string {
		t.Helper()
		job, refusal := rt.hub.StartTurnFor(nil, access.AnonymousIdentity, turns.TurnRequest{ConversationID: chat, Prompt: prompt})
		if refusal != nil {
			t.Fatal(refusal)
		}
		select {
		case <-job.Settled:
		case <-time.After(20 * time.Second):
			rt.hub.StopProcess(chat, "test timeout")
			t.Fatal("Codex timed out")
		}
		meta, err := rt.convs.Get(chat)
		if err != nil || meta.LastExitCode == nil || *meta.LastExitCode != 0 || meta.SessionID == "" {
			t.Fatalf("Codex turn failed: %v, messages %+v", err, mustMessages(t, rt.convs, chat))
		}
		return meta.SessionID
	}
	id := run(firstPrompt)
	pending := filepath.Join(rt.convs.ConvDir(chat), "codex-rollout-pending")
	if _, err := os.Stat(pending); interruptIndex && err != nil || !interruptIndex && !os.IsNotExist(err) {
		t.Fatalf("unexpected indexing state before restart: %v", err)
	}
	rollouts, err := filepath.Glob(filepath.Join(source, "sessions", "*", "*", "*", "*.jsonl"))
	if err != nil || len(rollouts) != 1 {
		t.Fatalf("expected one durable Codex rollout, got %v (%v)", rollouts, err)
	}
	journal := rollouts[0]
	initial, err := os.Stat(journal)
	if err != nil {
		t.Fatal(err)
	}
	select {
	case request := <-requests:
		if !strings.Contains(request, firstPrompt) {
			t.Fatalf("missing initial prompt: %s", request)
		}
	default:
		t.Fatal("Codex did not send the first prompt")
	}

	rt.hub.Shutdown()
	closeNative()
	if _, err := os.Stat(firstHome); !os.IsNotExist(err) {
		t.Fatalf("the first Codex credential home still exists: %v", err)
	}
	if relocateDCMS {
		rt.cfg.DCMSRoot = t.TempDir()
	}
	folder, err := rt.cfg.ResolveFolder("/")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("CODEX_HOME", source)
	t.Setenv("KIAO_TEST_INTERRUPT_CODEX_INDEX", "")
	if firstHome == startNative() {
		t.Fatal("restart reused the temporary credential home")
	}
	rt.convs, err = conversations.NewConversationStore(rt.convs.Dir)
	if err != nil {
		t.Fatal(err)
	}
	rt.hub = newSocketTestServerWith(t, rt.cfg, rt.convs).hub
	t.Cleanup(rt.hub.Shutdown)
	rt.hub.Harnesses.Set("codex", codexHarnessAt(rt.cfg, binary))
	if resumed := run(nextPrompt); resumed != id {
		t.Fatalf("restarted with session %s, want %s", resumed, id)
	}
	if _, err := os.Stat(firstHome); !os.IsNotExist(err) {
		t.Fatalf("a temporary resume alias remains after the turn: %v", err)
	}
	select {
	case request := <-requests:
		if strings.Count(request, firstPrompt) != 1 || !strings.Contains(request, "fixture reply") || !strings.Contains(request, nextPrompt) {
			t.Fatalf("Codex did not use the original context once: %s", request)
		}
		if !strings.Contains(request, "<cwd>"+folder.AbsolutePath+"</cwd>") {
			t.Fatalf("Codex did not send the resumed working directory %s", folder.AbsolutePath)
		}
	default:
		t.Fatal("Codex did not send the follow-up prompt")
	}
	final, err := os.Stat(journal)
	if err != nil || !os.SameFile(initial, final) || final.Size() <= initial.Size() {
		t.Fatalf("Codex did not append to the original rollout: %v", err)
	}
}
