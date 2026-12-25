package runnerhttp

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/hybridflow-runner/bitbucket"
	"kiao/worker/internal/hybridflow-runner/boards"
)

func TestDockerDelegatedBitbucketStatus(t *testing.T) {
	const origin = "https://api.bitbucket.org"
	const pr = "/2.0/repositories/team/project/pullrequests/42"
	const builds = "/2.0/repositories/team/project/commit/abcdef1/statuses"
	grant := containerexec.Grant{Operation: containerexec.Operation{
		Transport: bitbucket.StatusTransport, Destination: origin, Resource: pr, Method: http.MethodGet,
	}, Credential: credentials.Bitbucket}
	commitGrant := grant
	commitGrant.Resource = builds
	rt := dockerScript(t, containerexec.Profile{
		ID: "reports", Image: "golang@sha256:47667934874913a449b96faa7ef4777fa285d9ec29126ee80ed61c45b7cccf0e",
		Mounts: []containerexec.Mount{{Folder: "out", Access: "rw"}}, ScriptEnv: []string{"TOKEN"},
		Channels: []containerexec.Grant{grant, commitGrant},
	})
	token := rand.Text()
	if err := rt.cfg.Credentials.Put(credentials.Bitbucket, credentials.Values{Secret: token}); err != nil {
		t.Fatal(err)
	}
	var otherCalls, prCalls, buildCalls atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { otherCalls.Add(1) }))
	defer other.Close()
	api := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != "api.bitbucket.org" || r.Method != http.MethodGet || r.Header.Get("Authorization") != "Bearer "+token {
			t.Error("the provider did not receive the expected identity, host and method")
		}
		w.Header().Set("X-Upstream-Echo", token)
		switch r.URL.Path {
		case pr:
			if r.URL.RawQuery != "fields=state" {
				t.Error("unexpected pull request projection")
			}
			switch prCalls.Add(1) {
			case 1:
				_ = json.NewEncoder(w).Encode(map[string]string{"state": "MERGED", "echo": token})
			case 2:
				w.Header().Set("Location", other.URL+"/redirected")
				w.WriteHeader(http.StatusTemporaryRedirect)
				io.WriteString(w, token)
			case 3:
				_ = json.NewEncoder(w).Encode(map[string]string{"state": token})
			default:
				t.Error("unexpected extra PR call")
			}
		case builds:
			if r.URL.Query().Get("fields") != "next,values.state" {
				t.Error("unexpected commit status projection")
			}
			switch buildCalls.Add(1) {
			case 1:
				fmt.Fprintf(w, `{"next":%q,"values":[{"state":"SUCCESSFUL"}]}`, origin+builds+"?page=2")
			case 2:
				io.WriteString(w, `{"values":[{"state":"FAILED"}]}`)
			default:
				t.Error("unexpected extra build status page")
			}
		default:
			t.Error("request reached a different resource")
		}
	}))
	defer api.Close()
	// Keep the production origin, TLS and redirect policy. Only the test
	// worker's dialer and certificate trust point at the local Bitbucket fixture.
	wire := api.Client().Transport.(*http.Transport).Clone()
	defer wire.CloseIdleConnections()
	wire.TLSClientConfig.ServerName = "127.0.0.1"
	wire.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		switch addr {
		case "api.bitbucket.org:443":
			addr = api.Listener.Addr().String()
		case other.Listener.Addr().String():
		default:
			return nil, fmt.Errorf("unexpected test destination %q", addr)
		}
		return (&net.Dialer{}).DialContext(ctx, network, addr)
	}
	rt.cfg.Containers.Transports[bitbucket.StatusTransport] = bitbucket.DelegatedStatus{Store: rt.cfg.Credentials, HTTP: wire}
	rt.editFlowNode("script", func(n *boards.FlowNode) {
		n.Environment = map[string]string{"TOKEN": "{{credential.ATLASSIAN_BITBUCKET.secret}}"}
		n.Script = "touch out/raw-launched"
	})
	rt.play("script")
	rt.waitIdle()
	denied := scriptRunLogs(t, rt)
	if len(denied) != 1 || denied[0].Result != "failed" || denied[0].ExitCode != nil ||
		!strings.Contains(denied[0].Error, "ATLASSIAN_BITBUCKET.secret") || strings.Contains(denied[0].Error, token) {
		t.Fatal("the profile did not refuse direct access to the Bitbucket credential before launch")
	}
	if _, err := os.Stat(filepath.Join(rt.root, "out", "raw-launched")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("the script with the raw credential reference ran")
	}
	rt.editFlowNode("script", func(n *boards.FlowNode) {
		n.Environment = nil
		n.Script = `set -eu
hostname > out/container
env > out/observed
request() {
    data=$(printf '{"transport":"bitbucket-status","destination":"%s","resource":"%s","operation":"%s"}' "$1" "$2" "$3")
    status=$(curl --unix-socket "$KIAO_CHANNEL_SOCKET" -sS --dump-header /tmp/headers --output /tmp/body --write-out '%{http_code}' --json "$data" http://localhost/delegate)
    cat /tmp/headers /tmp/body >> out/observed
    cat /tmp/body
    test "$status" = "$4"
    test "$(cat /tmp/body)" = "$5"
}
api=https://api.bitbucket.org
pr=/2.0/repositories/team/project/pullrequests/42
request https://example.com "$pr" GET 403 ''
request "$api" /2.0/repositories/team/project/pullrequests/43 GET 403 ''
request "$api" "$pr?fields=author" GET 403 ''
request "$api" "$pr" POST 403 ''
request "$api" "$pr" GET 200 '{"state":"MERGED"}'
request "$api" "$pr" GET 502 ''
request "$api" "$pr" GET 502 ''
request "$api" /2.0/repositories/team/project/commit/abcdef1/statuses GET 200 '{"state":"FAILED"}'`
	})
	rt.play("script")
	rt.waitIdle()
	logs := scriptRunLogs(t, rt)
	if len(logs) != 1 || logs[0].ExitCode == nil || *logs[0].ExitCode != 0 ||
		logs[0].Stdout != "{\"state\":\"MERGED\"}\n{\"state\":\"FAILED\"}\n" || logs[0].Stderr != "" {
		t.Fatal("the System Script did not receive the expected public results")
	}
	session, err := rt.runner.Terminals.Get(logs[0].TerminalID)
	if err != nil {
		t.Fatal(err)
	}
	transcript, err := session.Read(0)
	if err != nil {
		t.Fatal(err)
	}
	observed, err := os.ReadFile(filepath.Join(rt.root, "out", "observed"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(observed)+logs[0].Stdout+logs[0].Stderr+string(transcript.Data), token) {
		t.Fatal("provider token found in the script environment, response, logs or terminal")
	}
	if prCalls.Load() != 3 || buildCalls.Load() != 2 || otherCalls.Load() != 0 {
		t.Fatalf("provider saw %d PR and %d build requests, redirect target saw %d", prCalls.Load(), buildCalls.Load(), otherCalls.Load())
	}
	assertContainerGone(t, rt, "container")
}
