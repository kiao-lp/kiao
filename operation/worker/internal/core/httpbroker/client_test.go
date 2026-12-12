package httpbroker

import (
	"encoding/json"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"testing"
)

func TestCallerClientsUseExecutionSocket(t *testing.T) {
	for _, tool := range []string{"python3", "curl"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skipf("caller tool %s unavailable", tool)
		}
	}
	// Keep the path below the Unix socket address length on the supported hosts.
	dir, err := os.MkdirTemp("", "broker-socket-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	socket := filepath.Join(dir, "channel.sock")
	ln, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	requests := make(chan map[string]any, 2)
	server := http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var v map[string]any
		if r.Method != "POST" || r.URL.RequestURI() != "/delegate/http" || r.Header.Get("Authorization") != "" || json.NewDecoder(r.Body).Decode(&v) != nil {
			http.Error(w, "invalid caller request", http.StatusBadRequest)
			return
		}
		requests <- v
		w.Write([]byte(`{"ok":true}`))
	})}
	go server.Serve(ln)
	defer server.Close()
	t.Setenv("KIAO_CHANNEL_SOCKET", socket)
	for _, tc := range []struct{ svc, kind, key, value string }{{"jira", "issue", "key", "ABC-1"}, {"asana", "task", "gid", "12001"}} {
		got := command(t, filepath.Join("testdata", "courtier-"+tc.svc), "python3", "scripts/client.py", tc.kind, "get", tc.value)
		if got != `{"ok":true}` {
			t.Fatalf("client output %s", got)
		}
		want := map[string]any{"integration": tc.svc, "operation": tc.svc + "." + tc.kind + ".get", "parameters": map[string]any{}, "resource": map[string]any{"type": tc.kind, tc.key: tc.value}}
		if received := <-requests; !reflect.DeepEqual(received, want) {
			t.Fatalf("request %+v", received)
		}
	}
}
