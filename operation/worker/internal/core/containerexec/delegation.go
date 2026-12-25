package containerexec

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/core/httpbroker"
)

// Operation is the complete authority requested by a process. Only a grant in its
// execution's private listener can supply the credential used by the transport.
type Operation struct {
	Transport   string `json:"transport"`
	Destination string `json:"destination"`
	Resource    string `json:"resource"`
	Method      string `json:"operation"`
}

type Grant struct {
	Operation
	Credential string `json:"credential"`
}

// Transport implementations validate service bindings and return a public result.
// Execute writes only the transport's public result. The broker keeps errors private.
type Transport interface {
	Check(Grant) error
	Execute(context.Context, Grant, io.Reader, io.Writer) error
}

const channelSocket = "/run/kiao/channel.sock"

func openChannel(ctx context.Context, dir string, grants []Grant, transports map[string]Transport) (func(), error) {
	return openExecutionChannel(ctx, dir, grants, transports, "", nil)
}

func openExecutionChannel(ctx context.Context, dir string, grants []Grant, transports map[string]Transport, model string, broker *httpbroker.Session) (func(), error) {
	allowed := make(map[Operation]Grant, len(grants))
	for _, g := range grants {
		if err := transports[g.Transport].Check(g); err != nil {
			return nil, err
		}
		allowed[g.Operation] = g
	}
	// A procfs directory descriptor also works for DCMS paths longer than sun_path.
	parent, err := os.Open(dir)
	if err != nil {
		return nil, err
	}
	defer parent.Close()
	socket := filepath.Join(dir, "channel.sock")
	l, err := net.ListenUnix("unix", &net.UnixAddr{Name: fmt.Sprintf("/proc/self/fd/%d/channel.sock", parent.Fd()), Net: "unix"})
	if err != nil {
		return nil, err
	}
	l.SetUnlinkOnClose(false)
	if err := os.Chmod(socket, 0666); err != nil {
		l.Close()
		return nil, err
	}
	lifetime, revoke := context.WithCancel(ctx)
	var streams sync.RWMutex
	server := &http.Server{
		BaseContext: func(net.Listener) context.Context { return lifetime },
		ReadTimeout: 5 * time.Second, WriteTimeout: 20 * time.Second, MaxHeaderBytes: 8192,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == httpbroker.Endpoint {
				if broker == nil {
					w.WriteHeader(http.StatusForbidden)
					return
				}
				streams.RLock()
				defer streams.RUnlock()
				broker.ServeHTTP(w, r)
				return
			}
			if r.URL.Path == responsesPath {
				serveResponses(w, r, model, allowed, transports[ResponsesTransport])
				return
			}
			if r.Method == http.MethodGet && r.URL.Path == gitEndpoint {
				streams.RLock()
				defer streams.RUnlock()
				serveGitStream(w, r, allowed, transports[GitSSHTransport])
				return
			}
			if r.Method != http.MethodPost || r.URL.RequestURI() != "/delegate" {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			var op Operation
			d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
			d.DisallowUnknownFields()
			if d.Decode(&op) != nil || d.Decode(&struct{}{}) != io.EOF {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			g, ok := allowed[op]
			if !ok || g.Transport == GitSSHTransport || g.Transport == ResponsesTransport || r.Context().Err() != nil {
				w.WriteHeader(http.StatusForbidden)
				return
			}
			if g.Transport == GHCRPushTransport {
				// A push can take as long as the script allows. Drain it on execution shutdown.
				_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
				streams.RLock()
				defer streams.RUnlock()
			}
			var result bytes.Buffer
			if err := transports[g.Transport].Execute(r.Context(), g, nil, &result); err != nil {
				w.WriteHeader(http.StatusBadGateway)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = result.WriteTo(w)
		}),
	}
	go server.Serve(l)
	return func() {
		revoke()
		// Cancel in-flight service calls and drain their handlers before releasing the execution.
		stop, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if server.Shutdown(stop) != nil {
			server.Close()
		}
		l.Close()
		_ = os.Remove(socket)
		// HTTP shutdown does not wait for upgraded connections.
		streams.Lock()
		streams.Unlock()
	}, nil
}

// HTTPStatus authenticates a fixed read against an existing KIAO service connection.
type HTTPStatus struct{ Store *credentials.Store }

func (h HTTPStatus) connection(g Grant) (credentials.Values, error) {
	if h.Store == nil || (g.Credential != credentials.Hybridflow && g.Credential != credentials.ResourceManager) {
		return credentials.Values{}, errors.New("http-status requires a worker service connection")
	}
	v := h.Store.Values(g.Credential)
	u, err := url.Parse(g.Destination)
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery ||
		(u.Scheme != "https" && !(u.Scheme == "http" && net.ParseIP(u.Hostname()).IsLoopback())) ||
		strings.TrimRight(v.URL, "/") != g.Destination || v.Secret == "" || strings.ContainsAny(v.Secret, "\r\n") {
		return credentials.Values{}, errors.New("http-status destination does not match a configured service connection")
	}
	if (g.Method != http.MethodGet && g.Method != http.MethodHead) || !strings.HasPrefix(g.Resource, "/") ||
		path.Clean(g.Resource) != g.Resource || strings.ContainsAny(g.Resource, "%?#\\\r\n") {
		return credentials.Values{}, errors.New("http-status requires GET or HEAD and an exact resource path")
	}
	return v, nil
}

func (h HTTPStatus) Check(g Grant) error { _, err := h.connection(g); return err }

func (h HTTPStatus) Execute(ctx context.Context, g Grant, _ io.Reader, out io.Writer) error {
	v, err := h.connection(g)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, g.Method, g.Destination+g.Resource, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+v.Secret)
	resp, err := statusClient.Do(req)
	if err != nil {
		return errors.New("service request failed")
	}
	resp.Body.Close()
	return json.NewEncoder(out).Encode(struct {
		Status int `json:"status"`
	}{resp.StatusCode})
}

var statusClient = &http.Client{
	Timeout: 15 * time.Second, Transport: &http.Transport{MaxIdleConnsPerHost: 2, IdleConnTimeout: 30 * time.Second},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}
