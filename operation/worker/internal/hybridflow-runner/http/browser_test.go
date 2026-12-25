package runnerhttp

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
)

func TestBrowserShare(t *testing.T) {
	store, cfg := newTurnRegistry(t)
	cfg.MCPPath = t.TempDir()
	cfg.DashboardMCPPath = ""
	// Exercise the usual initialize and tools/list checks even in a Go-only checkout.
	cfg.NodeBinary = "sh"
	mustWrite(t, filepath.Join(cfg.MCPPath, "dist", "dashboard-entry.js"), `
while read -r line; do
  case "$line" in
    *'"method":"initialize"'*) echo '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2024-11-05"}}';;
    *'"method":"tools/list"'*) echo '{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"dashboard","inputSchema":{"type":"object"}}]}}';;
  esac
done`)
	if bundle := os.Getenv("KIAO_TEST_DASHBOARD_MCP"); bundle != "" {
		cfg.MCPPath, cfg.NodeBinary = bundle, "node"
	}
	srv := newSocketTestServerWith(t, cfg, store)
	srv.turnTokens = srv.hub.TurnTokens
	harness := &publicationHarness{}
	srv.hub.Harnesses.Set(harnessapi.HarnessClaude, harness)
	conversation := mustCreateConversation(t, store, "")
	// The cancellation frame precedes the handler's deferred release of the
	// pending step. Observe both before issuing a new, independent request.
	stepReturned, markReturned := context.WithCancel(t.Context())
	defer markReturned()
	handler := srv.handler()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		handler.ServeHTTP(w, r)
		if r.URL.Path == "/hybridflow-runner/browser" && r.Context().Err() != nil {
			markReturned()
		}
	}))
	defer ts.Close()
	defer srv.hub.Shutdown()
	endpoint, _ := url.Parse(ts.URL)
	cfg.Port = endpoint.Port()

	owner := dialClaude(t, ts.URL)
	defer owner.Close()
	if readFrame(t, owner)["browserSharing"] != true {
		t.Fatal("sharing unavailable")
	}
	observer := dialClaude(t, ts.URL)
	defer observer.Close()
	readFrame(t, observer)
	sendFrame(t, observer, map[string]any{"type": "subscribe", "conversationId": conversation.ID})
	readUntil(t, observer, "not_running")
	sendFrame(t, owner, map[string]any{"type": "prompt", "conversationId": conversation.ID, "prompt": "guide me", "browserShareId": "share"})
	readUntil(t, owner, "start")
	readUntil(t, observer, "start")
	driver := harness.waitForDriver(t)
	run := driver.spawnedWith()
	if run.MCPToken == "" || !strings.Contains(run.Instructions, "kiao-dashboard") ||
		len(harness.servers) != 1 || harness.servers[0].Name != "kiao-dashboard" {
		t.Fatal("missing per-turn browser tool")
	}

	type response struct {
		status int
		body   string
	}
	call := func(ctx context.Context, token, body string) <-chan response {
		result := make(chan response, 1)
		go func() {
			req, _ := http.NewRequestWithContext(ctx, http.MethodPost, ts.URL+"/hybridflow-runner/browser", strings.NewReader(body))
			req.Header.Set("Authorization", "Bearer "+token)
			reply, err := ts.Client().Do(req)
			if err != nil {
				result <- response{0, err.Error()}
				return
			}
			defer reply.Body.Close()
			text, _ := io.ReadAll(reply.Body)
			result <- response{reply.StatusCode, string(text)}
		}()
		return result
	}
	check := func(pending <-chan response, status int, body string) {
		t.Helper()
		select {
		case reply := <-pending:
			if reply.status != status || !strings.Contains(reply.body, body) {
				t.Fatalf("received %+v, want %d %q", reply, status, body)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("browser request did not settle")
		}
	}
	observe := `{"action":"observe"}`
	ctx := t.Context()
	check(call(ctx, "", observe), 403, "running turn")
	for _, malformed := range []string{`{"action":"eval"}`, `{"action":"type","target":"a"}`, `{"action":"click"}`, `{"action":"observe","conversationId":"other"}`, observe + observe} {
		check(call(ctx, run.MCPToken, malformed), 400, "Invalid")
	}
	pending := call(ctx, run.MCPToken, observe)
	frame := readUntil(t, owner, "browser_request")
	if frame["browserShareId"] != "share" || frame["conversationId"] != conversation.ID || frame["turnId"] != run.Turn {
		t.Fatal(frame)
	}
	check(call(ctx, run.MCPToken, observe), 409, "pending")
	frame["type"], frame["result"] = "browser_reply", "wrong tab"
	sendFrame(t, observer, frame)
	// The second tab must see only its sync, never a browser request, even when subscribed.
	sendFrame(t, observer, map[string]any{"type": "subscribe", "conversationId": conversation.ID})
	if msg := readFrame(t, observer); msg["type"] != "sync" || msg["browserShareId"] != nil {
		t.Fatal(msg)
	}
	frame["turnId"] = "stale"
	sendFrame(t, owner, frame)
	frame["turnId"], frame["result"] = run.Turn, "visible controls"
	sendFrame(t, owner, frame)
	check(pending, 200, "visible controls")

	cancelled, cancel := context.WithCancel(ctx)
	pending = call(cancelled, run.MCPToken, `{"action":"click","target":"c1"}`)
	step := readUntil(t, owner, "browser_request")
	cancel()
	check(pending, 0, "canceled")
	if cancelled := readUntil(t, owner, "browser_cancel"); cancelled["requestId"] != step["requestId"] {
		t.Fatal(cancelled)
	}
	awaitLifecycleSignal(t, stepReturned.Done(), "the cancelled browser request did not return")
	pending = call(ctx, run.MCPToken, observe)
	readUntil(t, owner, "browser_request")
	sendFrame(t, owner, map[string]any{"type": "browser_revoke", "conversationId": conversation.ID, "browserShareId": "share"})
	check(pending, 409, "ended")
	check(call(ctx, run.MCPToken, observe), 409, "ended")
	driver.finish(0)
	readUntil(t, owner, "done")
	check(call(ctx, run.MCPToken, observe), 403, "running turn")

	// A settled transcript can still have a driver closing its event stream.
	awaitProcessRelease(t, srv.hub.GetJob(conversation.ID))
	sendFrame(t, owner, map[string]any{"type": "prompt", "conversationId": conversation.ID, "prompt": "ordinary turn"})
	readUntil(t, owner, "start")
	next := harness.last()
	if len(harness.servers) != 0 || next.spawnedWith().MCPToken != "" {
		t.Fatal("sharing leaked to next turn")
	}
	next.finish(0)
	readUntil(t, owner, "done")
	awaitProcessRelease(t, srv.hub.GetJob(conversation.ID))

	sendFrame(t, owner, map[string]any{"type": "prompt", "conversationId": conversation.ID, "prompt": "another guide", "browserShareId": "next"})
	readUntil(t, owner, "start")
	last := harness.last()
	pending = call(ctx, last.spawnedWith().MCPToken, observe)
	readUntil(t, owner, "browser_request")
	owner.Close()
	check(pending, 409, "ended")
	if !srv.hub.IsRunning(conversation.ID) {
		t.Fatal("disconnect stopped the turn")
	}
	last.finish(0)
	awaitProcessRelease(t, srv.hub.GetJob(conversation.ID))
}

func TestBrowserShareUnavailable(t *testing.T) {
	store, cfg := newTurnRegistry(t)
	cfg.DashboardMCPPath = t.TempDir()
	srv := newSocketTestServerWith(t, cfg, store)
	srv.hub.Harnesses.Set(harnessapi.HarnessClaude, &publicationHarness{})
	conversation := mustCreateConversation(t, store, "")
	ts := httptest.NewServer(srv.handler())
	defer ts.Close()
	defer srv.hub.Shutdown()
	owner := dialClaude(t, ts.URL)
	defer owner.Close()
	if readFrame(t, owner)["browserSharing"] != false {
		t.Fatal("advertised a missing Dashboard tool")
	}
	observer := dialClaude(t, ts.URL)
	defer observer.Close()
	readFrame(t, observer)
	subscribe := map[string]any{"type": "subscribe", "conversationId": conversation.ID}
	sendFrame(t, observer, subscribe)
	readUntil(t, observer, "not_running")
	sendFrame(t, owner, map[string]any{"type": "prompt", "conversationId": conversation.ID, "browserShareId": "shared", "prompt": "help"})
	if msg := readUntil(t, owner, "error"); msg["code"] != "browser_unavailable" || srv.hub.IsRunning(conversation.ID) {
		t.Fatal(msg)
	}
	sendFrame(t, observer, subscribe)
	if msg := readFrame(t, observer); msg["type"] != "not_running" {
		t.Fatalf("private refusal leaked to another tab: %v", msg)
	}
}
