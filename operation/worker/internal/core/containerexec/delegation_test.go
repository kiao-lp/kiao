package containerexec

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"kiao/worker/internal/core/httpbroker"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"kiao/worker/internal/core/credentials"
)

func TestDelegationIsScopedToOneExecution(t *testing.T) {
	for _, connection := range []struct{ credential, path, method string }{
		{credentials.Hybridflow, "/boards", http.MethodGet},
		{credentials.ResourceManager, "/agents", http.MethodHead},
	} {
		t.Run(connection.credential, func(t *testing.T) {
			testServiceDelegation(t, connection.credential, connection.path, connection.method)
		})
	}
}

func testServiceDelegation(t *testing.T, credential, resource, method string) {
	var calls, redirected atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { redirected.Add(1) }))
	defer other.Close()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != method || r.URL.Path != resource || r.Header.Get("Authorization") != "Bearer test-value" {
			t.Error("wrong service authority")
		}
		w.Header().Set("Location", other.URL+"/second")
		w.Header().Set("X-Reflected", r.Header.Get("Authorization"))
		w.WriteHeader(http.StatusFound)
		fmt.Fprint(w, r.Header.Get("Authorization"))
	}))
	defer upstream.Close()
	vault, err := credentials.Open(t.TempDir(), filepath.Join(t.TempDir(), "account"), "")
	if err != nil {
		t.Fatal(err)
	}
	save := func(url string) {
		t.Helper()
		if err := vault.Put(credential, credentials.Values{Secret: "test-value", URL: url}); err != nil {
			t.Fatal(err)
		}
	}
	save(upstream.URL)
	grant := Grant{Operation: Operation{Transport: "http-status", Destination: upstream.URL, Resource: resource, Method: method}, Credential: credential}
	request := func(client *http.Client, op Operation) (int, string, error) {
		b, _ := json.Marshal(op)
		res, err := client.Post("http://localhost/delegate", "application/json", strings.NewReader(string(b)))
		if err != nil {
			return 0, "", err
		}
		defer res.Body.Close()
		body, err := io.ReadAll(res.Body)
		return res.StatusCode, string(body), err
	}
	start := func(g Grant) (*http.Client, func()) {
		t.Helper()
		dir := t.TempDir()
		stop, err := openChannel(t.Context(), dir, []Grant{g}, map[string]Transport{"http-status": HTTPStatus{Store: vault}})
		if err != nil {
			t.Fatal(err)
		}
		transport := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", filepath.Join(dir, "channel.sock"))
		}}
		t.Cleanup(transport.CloseIdleConnections)
		return &http.Client{Transport: transport}, stop
	}
	first, stopFirst := start(grant)
	otherGrant := grant
	otherGrant.Resource = "/second"
	second, stopSecond := start(otherGrant)
	defer stopSecond()
	if status, body, err := request(first, grant.Operation); err != nil || status != 200 || strings.TrimSpace(body) != `{"status":302}` {
		t.Fatalf("unexpected public result %d %q %v", status, body, err)
	}
	if status, _, _ := request(second, grant.Operation); status != 403 {
		t.Fatal("another profile reused the grant")
	}
	save(upstream.URL + "/changed")
	if status, _, _ := request(first, grant.Operation); status != 502 {
		t.Fatal("destination change did not revoke service access")
	}
	stopFirst()
	if _, _, err := request(first, grant.Operation); err == nil {
		t.Fatal("closed execution still serves requests")
	}
	if calls.Load() != 1 {
		t.Fatalf("upstream received %d requests", calls.Load())
	}
	if redirected.Load() != 0 {
		t.Fatal("the redirect target received a delegated request")
	}
}

func TestHTTPBrokerExecutionShutdown(t *testing.T) {
	started, cancelled := make(chan struct{}), make(chan struct{})
	provider := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		<-r.Context().Done()
		close(cancelled)
	}))
	defer provider.Close()
	vault, err := credentials.Open(t.TempDir(), filepath.Join(t.TempDir(), "account"), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	reg, err := httpbroker.OpenRegistry(vault.Location())
	if err != nil {
		t.Fatal(err)
	}
	repo := filepath.Join(t.TempDir(), "package")
	out, err := exec.Command("sh", "../httpbroker/testdata/repository.sh", "courtier-jira", repo).Output()
	if err != nil {
		t.Fatal(err)
	}
	rec, err := reg.Import(repo, strings.TrimSpace(string(out)))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = reg.Approve(rec.Revision); err != nil {
		t.Fatal(err)
	}
	c := httpbroker.Connection{BaseURL: provider.URL, Type: "atlassian-jira", AuthScheme: "jiraBasic", Mode: "basic", User: "test", Secret: "cancel-witness"}
	b, _ := json.Marshal(c)
	if err = httpbroker.ConfigureConnection(vault, "test", bytes.NewReader(b)); err != nil {
		t.Fatal(err)
	}
	broker := httpbroker.Broker{Store: vault, Registry: reg, Transport: provider.Client().Transport}
	session, err := broker.Open([]httpbroker.Grant{{Approval: rec.Revision, OperationID: "jira.issue.get", Resource: map[string]any{"type": "issue", "key": "ABC-1"}, Connection: "test"}}, func() bool { return true })
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	stop, err := openExecutionChannel(t.Context(), dir, nil, nil, "", session)
	if err != nil {
		t.Fatal(err)
	}
	shutdown := sync.OnceFunc(stop)
	defer shutdown()
	socket := filepath.Join(dir, "channel.sock")
	transport := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", socket)
	}}
	defer transport.CloseIdleConnections()
	client := http.Client{Transport: transport}
	done := make(chan struct{})
	go func() {
		defer close(done)
		resp, err := client.Post("http://localhost/delegate/http", "application/json", strings.NewReader(`{"integration":"jira","operation":"jira.issue.get","resource":{"type":"issue","key":"ABC-1"},"parameters":{}}`))
		if err == nil {
			io.Copy(io.Discard, resp.Body)
			resp.Body.Close()
		}
	}()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("service did not receive request")
	}
	shutdown()
	select {
	case <-cancelled:
	case <-time.After(time.Second):
		t.Fatal("worker left the call running")
	}
	<-done
	if _, err = os.Stat(socket); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("socket survived shutdown")
	}
	if conn, err := net.Dial("unix", socket); err == nil {
		conn.Close()
		t.Fatal("execution still accepts requests")
	}
}
