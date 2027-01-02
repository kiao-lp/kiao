package httpapi

import (
	"crypto/rand"
	"encoding/json"
	"net/http"
	"sync"
	"time"

	"kiao/hybridflow-store/adapters/auth"
	"kiao/hybridflow-store/lib/httpx"
)

// The relay only pairs open HTTP requests. Taking a message consumes it even if
// the connection breaks. Only the workers understand the playback payload.
type runnerRelay struct {
	mu      sync.Mutex
	calls   map[string]*relayCall
	changed chan struct{}
}

type relayCall struct {
	runner string
	body   json.RawMessage
	taken  chan struct{}
	reply  chan json.RawMessage
}

func registerRunnerRelay(mux *http.ServeMux) {
	relay := &runnerRelay{calls: make(map[string]*relayCall), changed: make(chan struct{})}
	for path, handler := range map[string]http.HandlerFunc{
		"send": relay.send, "receive": relay.receive, "reply/{ticket}": relay.reply,
	} {
		mux.HandleFunc("POST /runner-relay/v1/{runner}/"+path, func(w http.ResponseWriter, r *http.Request) {
			if !auth.From(r.Context()).Service() {
				httpx.WriteError(w, r, httpx.Errorf(http.StatusForbidden, "Runner delegation requires the Hybridflow service credential."))
				return
			}
			handler(w, r)
		})
	}
}

func (s *runnerRelay) send(w http.ResponseWriter, r *http.Request) {
	body, err := decode[json.RawMessage](r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	ticket := rand.Text()
	call := &relayCall{runner: r.PathValue("runner"), body: body, taken: make(chan struct{}), reply: make(chan json.RawMessage, 1)}
	s.mu.Lock()
	s.calls[ticket] = call
	close(s.changed)
	s.changed = make(chan struct{})
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.calls, ticket)
		s.mu.Unlock()
	}()

	select {
	case <-r.Context().Done():
		return
	case <-time.After(3 * time.Second):
		// Exclude a simultaneous take before reporting non-delivery.
		s.mu.Lock()
		available := call.body != nil
		if available {
			delete(s.calls, ticket)
		}
		s.mu.Unlock()
		if available {
			httpx.WriteError(w, r, httpx.Errorf(http.StatusFailedDependency, "The runner is offline or does not support delegation. Check its connection, service credential and version."))
			return
		}
	case <-call.taken:
	}
	select {
	case <-r.Context().Done():
	case <-time.After(9 * time.Second):
		httpx.WriteError(w, r, httpx.Errorf(http.StatusGatewayTimeout, "The runner received the request but did not confirm its outcome."))
	case response := <-call.reply:
		httpx.WriteJSON(w, http.StatusOK, response)
	}
}

func (s *runnerRelay) receive(w http.ResponseWriter, r *http.Request) {
	timeout := time.After(10 * time.Second)
	for {
		s.mu.Lock()
		for ticket, call := range s.calls {
			if call.runner != r.PathValue("runner") || call.body == nil {
				continue
			}
			body := call.body
			call.body = nil
			close(call.taken)
			s.mu.Unlock()
			httpx.WriteJSON(w, http.StatusOK, map[string]any{"ticket": ticket, "body": body})
			return
		}
		changed := s.changed
		s.mu.Unlock()
		select {
		case <-r.Context().Done():
			return
		case <-timeout:
			w.WriteHeader(http.StatusNoContent)
			return
		case <-changed:
		}
	}
}

func (s *runnerRelay) reply(w http.ResponseWriter, r *http.Request) {
	body, err := decode[json.RawMessage](r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	s.mu.Lock()
	call := s.calls[r.PathValue("ticket")]
	if call == nil || call.runner != r.PathValue("runner") || call.body != nil {
		s.mu.Unlock()
		httpx.WriteError(w, r, httpx.Errorf(http.StatusNotFound, "The relay request has expired."))
		return
	}
	delete(s.calls, r.PathValue("ticket"))
	s.mu.Unlock()
	call.reply <- body
	w.WriteHeader(http.StatusNoContent)
}
