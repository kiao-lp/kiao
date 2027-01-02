package mcp

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"kiao/worker/internal/core/equipment"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const healthyStdio = `while IFS= read -r line; do
case "$line" in
  *'"method":"initialize"'*) echo '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2024-11-05"}}';;
  *'"method":"tools/list"'*) echo '{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"run","inputSchema":{"type":"object"}}]}}';;
esac
done`

func TestStdioChecksPresenceAndRunsInternalDiagnostic(t *testing.T) {
	t.Setenv("CHECK_API_KEY", "private-key-from-runner")
	t.Setenv("KIAO_MCP_DIAGNOSTIC", "1")
	command := filepath.Join(t.TempDir(), "disappeared")
	servers := []equipment.MCPServer{
		{Name: "healthy", Command: "/bin/sh", Args: []string{"-c", healthyStdio}},
		{Name: "absent", Command: command},
		{Name: "internal", Command: "/bin/sh", Args: []string{"-c", `
if [ "$KIAO_MCP_DIAGNOSTIC" = 1 ]; then
  echo "Upstream service refused connection ($CHECK_API_KEY)" >&2
  exit 7
fi
` + healthyStdio}},
		{Name: "environment", Env: map[string]string{"KEY": "${KIAO_MCP_TEST_MISSING_AUTH}"}},
	}
	t.Setenv("KIAO_MCP_TEST_MISSING_AUTH", "")
	if normal := Check(t.Context(), t.TempDir(), servers, "", nil); !normal[2].Available {
		t.Fatalf("protocol check ran the startup diagnostic: %+v", normal[2])
	}
	out := Check(t.Context(), t.TempDir(), servers, "", func(name string) bool { return name == "internal" })
	if !out[0].Available || out[0].Tools != 1 {
		t.Fatalf("healthy server: %+v", out[0])
	}
	if out[1].Stage != "launch" || !strings.Contains(out[1].Message, command) {
		t.Fatalf("missing command: %+v", out[1])
	}
	if out[2].Available || !strings.Contains(out[2].Message, "Upstream service refused connection") || strings.Contains(out[2].Message, "private-key-from-runner") {
		t.Fatalf("internal diagnostic: %+v", out[2])
	}
	if out[3].Stage != "environment" || !strings.Contains(out[3].Message, "KIAO_MCP_TEST_MISSING_AUTH") {
		t.Fatalf("missing environment: %+v", out[3])
	}
}

func TestProbeMediaTypeIgnoresUnusedParameters(t *testing.T) {
	var header strings.Builder
	header.WriteString("application/json; charset=utf-8")
	for i := range 128 {
		fmt.Fprintf(&header, "; extra%d*0=data", i)
	}
	value := header.String()
	if got := probeMediaType(value); got != "application/json" {
		t.Fatal(got)
	}
	if allocs := testing.AllocsPerRun(20, func() { probeMediaType(value) }); allocs > 1 {
		t.Fatalf("decoding the base type took %.0f allocations", allocs)
	}
	for _, invalid := range []string{"application/json extra", "text/" + strings.Repeat("x", 256)} {
		if got := probeMediaType(invalid); got != "" {
			t.Errorf("unexpected diagnostic type %q", got)
		}
	}
}

func TestHTTPCheckUsesHeadersAndSessionWithEventStream(t *testing.T) {
	t.Setenv("KIAO_TEST_MCP_TOKEN", "check-token")
	remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer check-token" {
			http.Error(w, "auth required", http.StatusUnauthorized)
			return
		}
		if r.Method == http.MethodDelete {
			if r.Header.Get("Mcp-Session-Id") != "diagnostic-session" {
				t.Error("missing session at cleanup")
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		var frame rpcMessage
		if err := json.NewDecoder(r.Body).Decode(&frame); err != nil {
			t.Error(err)
			return
		}
		if frame.Method == "initialize" {
			w.Header().Set("Mcp-Session-Id", "diagnostic-session")
			w.Header().Set("Content-Type", "Application/JSON; charset=UTF-8")
			fmt.Fprint(w, `{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-03-26"}}`)
			return
		}
		if r.Header.Get("Mcp-Session-Id") != "diagnostic-session" || r.Header.Get("Mcp-Protocol-Version") != "2025-03-26" {
			t.Error("missing negotiated headers")
		}
		if frame.Method == "notifications/initialized" {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		w.Header().Set("Content-Type", `Text/Event-Stream ; charset="utf-8"`)
		fmt.Fprint(w, "data: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"tools\":[]}}\n\n")
	}))
	defer remote.Close()
	servers := []equipment.MCPServer{
		{Name: "stream", Type: equipment.MCPHTTP, URL: remote.URL, Headers: map[string]string{"Authorization": "Bearer ${KIAO_TEST_MCP_TOKEN}"}},
		{Name: "denied", Type: equipment.MCPHTTP, URL: remote.URL},
	}
	results := Check(t.Context(), "", servers, "", nil)
	if !results[0].Available || results[1].Stage != "initialize" || !strings.Contains(results[1].Message, "401") {
		t.Fatalf("HTTP checks: %+v", results)
	}
}

func TestProbeStopsUnresponsiveProcess(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()
	_, err := Probe(ctx, equipment.MCPServer{Command: "/bin/sh", Args: []string{"-c", "sleep 30"}}, "")
	if err == nil || !strings.Contains(err.Error(), "deadline exceeded") {
		t.Fatalf("timeout: %v", err)
	}
}

func startProbeServer(t *testing.T, script string) *stdioProcess {
	t.Helper()
	child, err := startStdio(equipment.MCPServer{Command: "/bin/sh", Args: []string{"-c", script}}, "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(child.close)
	return child
}

func TestStdioProbeExitDuringInitialize(t *testing.T) {
	const fail = "echo 'missing argument' >&2; exit 2"
	check := func(t *testing.T, child *stdioProcess) {
		t.Helper()
		_, err := probeStdio(t.Context(), child)
		const want = "initialize: server exited without answering (exit status 2)\nmissing argument"
		if err == nil || err.Error() != want {
			t.Fatalf("diagnostic = %v, want %q", err, want)
		}
	}
	t.Run("before write, stdin closed by Wait", func(t *testing.T) {
		child := startProbeServer(t, fail)
		<-child.done
		check(t, child)
	})
	t.Run("before write, only the reader closed", func(t *testing.T) {
		child := startProbeServer(t, fail)
		<-child.done
		// Recreate the pipe between the server's exit and Wait closing our writer.
		reader, writer, err := os.Pipe()
		if err != nil {
			t.Fatal(err)
		}
		reader.Close()
		defer writer.Close()
		child.input = writer
		check(t, child)
	})
	t.Run("after write", func(t *testing.T) {
		check(t, startProbeServer(t, "read -r request || exit 3; "+fail))
	})
}

func TestStdioProbeCancellationTakesPrecedenceOverClosedInput(t *testing.T) {
	child := startProbeServer(t, "exit 2")
	<-child.done
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	_, err := probeStdio(ctx, child)
	if err == nil || !errors.Is(err.cause, context.Canceled) {
		t.Fatalf("cancellation: %v", err)
	}
}

func TestStdioProbeDistinguishesOtherFailuresFromExit(t *testing.T) {
	for _, test := range []struct{ name, script, want string }{
		{"output closed while running", "exec 1>&-; read -r request; read -r more", "server closed the connection without answering"},
		{"invalid reply", "read -r request; echo invalid; exit 2", "server sent invalid JSON-RPC"},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, err := probeStdio(t.Context(), startProbeServer(t, test.script))
			if err == nil || !strings.HasPrefix(err.Error(), "initialize: "+test.want) {
				t.Fatalf("diagnostic = %v, want %q", err, test.want)
			}
		})
	}
}

func TestStdioProbePreservesOtherWriteErrors(t *testing.T) {
	reader, writer, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	writer.Close()

	probe := stdioProbe{input: reader} // Writing to a read-only file is a different failure.
	if _, err := probe.exchange("initialize", 1, nil); err == nil || err == errStdioClosed {
		t.Fatalf("write to read-only file: %v", err)
	}
	probe.input = writer
	if _, err := probe.exchange("notifications/initialized", 0, nil); !errors.Is(err, os.ErrClosed) {
		t.Fatalf("closed writer after initialize succeeded: %v", err)
	}
}

func TestStdioCrashReturnsToolErrorsWithoutClosingConnection(t *testing.T) {
	script := `while IFS= read -r line; do
case "$line" in
  *'"id":1'*) echo '{"jsonrpc":"2.0","id":1,"result":{}}';;
	  *'"id":3'*) echo "Binary crashed during work ($RELAY_TEST_TOKEN)" >&2; exit 7;;
esac
done`
	t.Setenv("RELAY_TEST_TOKEN", "not-in-result")
	input, requests, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer input.Close()
	defer requests.Close()
	replies, output, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer replies.Close()
	defer output.Close()
	_ = replies.SetReadDeadline(time.Now().Add(3 * time.Second))
	done := make(chan error, 1)
	go func() {
		done <- relayStdio(equipment.MCPServer{Name: "crashing", Command: "/bin/sh", Args: []string{"-c", script}}, input, output)
	}()
	read := bufio.NewReader(replies)
	call := func(id int) {
		t.Helper()
		if err := writeFrame(requests, requestFrame("tools/call", id, map[string]string{"name": "run"})); err != nil {
			t.Fatal(err)
		}
	}
	response := func() string {
		t.Helper()
		line, err := read.ReadString('\n')
		if err != nil {
			t.Fatal(err)
		}
		return line
	}
	call(1)
	if line := response(); !strings.Contains(line, `"id":1,"result":{}`) {
		t.Fatalf("reply before crash: %s", line)
	}
	call(2)
	call(3)
	for range 2 {
		if line := response(); !strings.Contains(line, `"isError":true`) || !strings.Contains(line, "Binary crashed during work") || strings.Contains(line, "not-in-result") {
			t.Fatalf("pending tool result: %s", line)
		}
	}
	call(4)
	if line := response(); !strings.Contains(line, `"id":4`) || !strings.Contains(line, `"isError":true`) {
		t.Fatalf("new call after crash: %s", line)
	}
	requests.Close()
	select {
	case err := <-done:
		if err != nil && err != io.EOF {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("relay kept running after the client disconnected")
	}
}
