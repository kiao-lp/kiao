package containerexec

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"github.com/gorilla/websocket"
	"kiao/worker/internal/core/credentials"
)

const (
	GitSSHTransport = "git-ssh"
	gitEndpoint     = "/git-ssh"
	gitHelper       = "/run/kiao/git-ssh"
	gitChunk        = 32 << 10
)

// GitSSH opens only a pack service bound to a named key in the worker's vault.
type GitSSH struct{ Store *credentials.Store }

func (t GitSSH) connection(g Grant) (*credentials.GitConnection, error) {
	id, ok := strings.CutPrefix(g.Credential, credentials.GitPrefix)
	if t.Store == nil || !ok || !credentials.NamedID.MatchString(id) {
		return nil, errors.New("git-ssh requires a named Git SSH credential")
	}
	return credentials.BindGit(t.Store.Values(g.Credential), credentials.GitOperation{
		Destination: g.Destination, Resource: g.Resource, Method: g.Method,
	})
}

func (t GitSSH) Check(g Grant) error {
	_, err := t.connection(g)
	return err
}

func (t GitSSH) Execute(ctx context.Context, g Grant, stdin io.Reader, stdout io.Writer) error {
	c, err := t.connection(g)
	if err != nil {
		return err
	}
	return c.Run(ctx, stdin, stdout)
}

// Stage the running helper version through the qualified workspace. The Docker daemon
// can see this file even when the worker runs in a container with a different root.
func stageWorkerHelper(dir string) error {
	src, err := os.Open("/proc/self/exe")
	if err != nil {
		return err
	}
	defer src.Close()
	dst, err := os.OpenFile(filepath.Join(dir, "worker-helper"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0555)
	if err != nil {
		return err
	}
	_, err = io.Copy(dst, src)
	return errors.Join(err, dst.Chmod(0555), dst.Close())
}

type gitStream struct{ *websocket.Conn }

// Binary messages carry pack bytes. A text message records stdin EOF or the
// remote command result, so a broken connection can never report a successful push.
func (s gitStream) Write(p []byte) (int, error) {
	n := 0
	for len(p) != 0 {
		size := min(len(p), gitChunk)
		if err := s.WriteMessage(websocket.BinaryMessage, p[:size]); err != nil {
			return n, err
		}
		n += size
		p = p[size:]
	}
	return n, nil
}

func (s gitStream) receive(out io.Writer, end string) error {
	for {
		kind, data, err := s.ReadMessage()
		if err != nil {
			return err
		}
		switch kind {
		case websocket.BinaryMessage:
			if _, err := out.Write(data); err != nil {
				return err
			}
		case websocket.TextMessage:
			if string(data) == end {
				return nil
			}
			return errors.New("Git SSH stream failed")
		}
	}
}

var gitUpgrade = websocket.Upgrader{}

func serveGitStream(w http.ResponseWriter, r *http.Request, allowed map[Operation]Grant, transport Transport) {
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || len(q) != 3 || len(q["destination"]) != 1 || len(q["resource"]) != 1 || len(q["operation"]) != 1 {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	g, ok := allowed[Operation{Transport: GitSSHTransport, Destination: q.Get("destination"), Resource: q.Get("resource"), Method: q.Get("operation")}]
	if !ok || transport == nil || r.Context().Err() != nil {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	ws, err := gitUpgrade.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	ws.SetReadLimit(gitChunk)
	stream := gitStream{ws}
	ctx, cancel := context.WithCancel(r.Context())
	in, writer := io.Pipe()
	closed := make(chan struct{})
	context.AfterFunc(ctx, func() {
		ws.Close()
		in.CloseWithError(ctx.Err())
		close(closed)
	})
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer cancel()
		err := stream.receive(writer, "eof")
		writer.CloseWithError(err)
		if err == nil {
			// EOF closes only Git stdin. Continue observing the client's lifetime.
			_, _, _ = ws.NextReader()
		}
	}()
	defer func() {
		cancel()
		<-closed
		<-done
	}()

	result := "ok"
	if err := transport.Execute(ctx, g, in, stream); err != nil || ctx.Err() != nil {
		result = "failed"
	}
	_ = ws.WriteMessage(websocket.TextMessage, []byte(result))
}

func runGitHelper(args []string) error {
	op, err := credentials.ParseGitCommand(args)
	if err != nil {
		return err
	}
	socket := os.Getenv("KIAO_CHANNEL_SOCKET")
	dialer := websocket.Dialer{NetDialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", socket)
	}}
	q := url.Values{"destination": {op.Destination}, "resource": {op.Resource}, "operation": {op.Method}}
	ws, _, err := dialer.Dial("ws://localhost"+gitEndpoint+"?"+q.Encode(), nil)
	if err != nil {
		return errors.New("Git SSH delegation is unavailable or this operation is outside the execution profile")
	}
	defer ws.Close()
	ws.SetReadLimit(gitChunk)
	stream := gitStream{ws}
	go func() {
		if _, err := io.Copy(stream, os.Stdin); err != nil || ws.WriteMessage(websocket.TextMessage, []byte("eof")) != nil {
			ws.Close()
		}
	}()
	if err := stream.receive(os.Stdout, "ok"); err != nil {
		return errors.New("could not complete the delegated Git operation with the configured repository and SSH keys")
	}
	return nil
}

// RunGitHelper dispatches the container-side form of the worker's Git SSH hook.
// This mode opens the execution socket and never initializes the worker or its vault.
func RunGitHelper() bool {
	if len(os.Args) < 3 || os.Args[1] != "credential-git-ssh" || os.Args[2] != "--channel" {
		return false
	}
	if err := runGitHelper(os.Args[3:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	os.Exit(0)
	return true
}
