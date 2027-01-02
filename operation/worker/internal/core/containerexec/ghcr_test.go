package containerexec

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"kiao/worker/internal/core/credentials"
)

func TestGHCRPushDelegatesOnlyTheGrantedTag(t *testing.T) {
	dir := t.TempDir()
	store, err := credentials.Open(t.TempDir(), filepath.Join(t.TempDir(), "account"), "")
	if err != nil {
		t.Fatal(err)
	}
	grant := Grant{Operation{GHCRPushTransport, "https://ghcr.io", "/example/kiao:latest", "PUSH"}, credentials.GHCRPrefix + "release"}
	v := credentials.Values{User: "owner", Secret: "test-token", URL: "https://ghcr.io/example/kiao"}
	if err := store.Put(grant.Credential, v); err != nil {
		t.Fatal(err)
	}
	configPaths := make(chan string, 4)
	p := GHCRPush{Store: store, private: dir, command: func(ctx context.Context, args ...string) *exec.Cmd {
		if len(args) != 5 || args[0] != "--config" || !slices.Equal(args[2:], []string{"image", "push", "ghcr.io/example/kiao:latest"}) {
			t.Errorf("unexpected Docker arguments: %v", args)
			return exec.CommandContext(ctx, "/bin/false")
		}
		config := filepath.Join(args[1], "config.json")
		configPaths <- config
		body, err := os.ReadFile(config)
		if err != nil || string(body) != `{"auths":{"ghcr.io":{"auth":"b3duZXI6dGVzdC10b2tlbg=="}}}` {
			t.Error("the worker did not configure the expected registry identity")
		}
		info, err := os.Stat(config)
		if err != nil || info.Mode().Perm() != 0600 {
			t.Error("the worker did not make its Docker configuration private")
		}
		return exec.CommandContext(ctx, "/bin/echo", v.Secret)
	}}
	stop, err := openChannel(t.Context(), dir, []Grant{grant}, map[string]Transport{GHCRPushTransport: p})
	if err != nil {
		t.Fatal(err)
	}
	defer stop()
	transport := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", filepath.Join(dir, "channel.sock"))
	}}
	defer transport.CloseIdleConnections()
	client := &http.Client{Transport: transport}
	request := func(op Operation) (int, string) {
		t.Helper()
		body, err := json.Marshal(op)
		if err != nil {
			t.Fatal(err)
		}
		resp, err := client.Post("http://localhost/delegate", "application/json", bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		output, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatal(err)
		}
		return resp.StatusCode, strings.TrimSpace(string(output))
	}
	other := grant.Operation
	other.Resource = "/example/kiao:other"
	if status, _ := request(other); status != 403 {
		t.Fatalf("ungranted tag returned %d", status)
	}
	if status, body := request(grant.Operation); status != 200 || body != `{"image":"ghcr.io/example/kiao:latest"}` {
		t.Fatalf("unexpected public push result %d %q", status, body)
	}
	select {
	case config := <-configPaths:
		if _, err := os.Stat(config); !os.IsNotExist(err) {
			t.Fatal("temporary registry credential survived the push")
		}
	default:
		t.Fatal("no push was delegated")
	}
	if err := store.Put(grant.Credential, credentials.Values{User: v.User, Secret: v.Secret, URL: "https://ghcr.io/example/other"}); err != nil {
		t.Fatal(err)
	}
	if status, _ := request(grant.Operation); status != 502 || len(configPaths) != 0 {
		t.Fatal("the publisher used a credential whose repository binding changed")
	}
	if _, err := store.ScriptSecrets().Resolve(grant.Credential, "secret"); err == nil {
		t.Fatal("a script could read the registry credential")
	}
}
