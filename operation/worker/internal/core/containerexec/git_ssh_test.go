package containerexec

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"io"
	"net"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"golang.org/x/crypto/ssh"
	"kiao/worker/internal/core/credentials"
)

func TestGitChannelRevocation(t *testing.T) {
	// Hold the SSH handshake open to observe cancellation before any authentication.
	upstream, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer upstream.Close()
	destination := "ssh://git@" + upstream.Addr().String()
	g := Grant{Operation: Operation{Transport: GitSSHTransport, Destination: destination, Resource: "/team/repo.git", Method: "read"}, Credential: "GIT_SSH.reader"}
	store, err := credentials.Open(t.TempDir(), filepath.Join(t.TempDir(), "account"), "")
	if err != nil {
		t.Fatal(err)
	}
	_, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(key)
	if err != nil {
		t.Fatal(err)
	}
	pemKey, err := ssh.MarshalPrivateKey(key, "")
	if err != nil {
		t.Fatal(err)
	}
	values := credentials.Values{Secret: string(pem.EncodeToMemory(pemKey)), URL: destination + g.Resource,
		HostKey: strings.TrimSpace(string(ssh.MarshalAuthorizedKey(signer.PublicKey())))}
	save := func(v credentials.Values) {
		t.Helper()
		if err := store.Put(g.Credential, v); err != nil {
			t.Fatal(err)
		}
	}
	save(values)
	transport := GitSSH{Store: store}
	write := g
	write.Method = "write"
	if transport.Check(write) == nil {
		t.Fatal("a read credential admitted a write grant")
	}
	dir := t.TempDir()
	stop, err := openChannel(t.Context(), dir, []Grant{g}, map[string]Transport{GitSSHTransport: transport})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(stop)
	dial := func(op Operation) (*websocket.Conn, *http.Response, error) {
		d := websocket.Dialer{NetDialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", filepath.Join(dir, "channel.sock"))
		}}
		query := url.Values{"destination": {op.Destination}, "resource": {op.Resource}, "operation": {op.Method}}
		return d.Dial("ws://localhost"+gitEndpoint+"?"+query.Encode(), nil)
	}
	for _, field := range []string{"destination", "resource", "operation"} {
		op := g.Operation
		switch field {
		case "destination":
			op.Destination = "ssh://another@" + upstream.Addr().String()
		case "resource":
			op.Resource = "team/repo.git"
		case "operation":
			op.Method = "write"
		}
		if _, res, err := dial(op); err == nil || res == nil || res.StatusCode != 403 {
			t.Fatalf("did not deny mismatched %s", field)
		}
	}
	changed := values
	changed.URL += ".other"
	save(changed)
	conn, _, err := dial(g.Operation)
	if err != nil {
		t.Fatal(err)
	}
	kind, msg, err := conn.ReadMessage()
	conn.Close()
	if err != nil || kind != websocket.TextMessage || string(msg) != "failed" {
		t.Fatal("accepted changed credential URL")
	}
	save(values)
	conn, _, err = dial(g.Operation)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := upstream.(*net.TCPListener).SetDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	remote, err := upstream.Accept()
	if err != nil {
		t.Fatal(err)
	}
	defer remote.Close()
	stop()
	if err := remote.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	if _, err := io.Copy(io.Discard, remote); err != nil {
		t.Fatalf("SSH handshake survived stop: %v", err)
	}
	if _, _, err := dial(g.Operation); err == nil {
		t.Fatal("expired Git socket granted a fresh request")
	}
}
