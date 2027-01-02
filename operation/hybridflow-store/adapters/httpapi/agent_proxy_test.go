package httpapi_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"kiao/hybridflow-store/adapters/agentclient"
	"kiao/hybridflow-store/adapters/auth"
	"kiao/hybridflow-store/adapters/httpapi"
)

func TestAgentStreamAbortReachesHTTPServer(t *testing.T) {
	// ReverseProxy aborts when the upstream body breaks after the status was sent.
	abort := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		panic(http.ErrAbortHandler)
	})
	api := httpapi.New(httpapi.Options{AgentAPI: abort})
	handler := api.Handler(auth.New(auth.Options{Mode: "debug"}), nil)
	w := httptest.NewRecorder()
	defer func() {
		if p := recover(); p != http.ErrAbortHandler || w.Body.Len() != 0 {
			t.Errorf("abort = %v, appended body = %q", p, w.Body)
		}
	}()
	handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/agents", nil))
}

func TestAgentProxyStreamsThroughMiddleware(t *testing.T) {
	for _, protocol := range []string{"HTTP/1.1", "HTTP/2.0"} {
		t.Run(protocol, func(t *testing.T) {
			const first, last = "data: ready\n\n", "data: done\n\n"
			// The upstream cannot finish until the client has read the first event.
			resume := make(chan struct{}, 1)
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "text/event-stream")
				w.Header().Set("Trailer", "X-Step")
				io.WriteString(w, first)
				w.(http.Flusher).Flush()
				select {
				case <-resume:
				case <-r.Context().Done():
					return
				}
				io.WriteString(w, last)
				w.Header().Add("X-Step", "one")
				w.Header().Add("X-Step", "two")
				w.Header().Set(http.TrailerPrefix+"X-Count", "2")
			}))
			defer upstream.Close()
			agents, err := agentclient.New(upstream.URL, "", nil, true)
			if err != nil {
				t.Fatal(err)
			}
			api := httpapi.New(httpapi.Options{AgentAPI: agents.Proxy()})
			server := httptest.NewUnstartedServer(api.Handler(auth.New(auth.Options{Mode: "debug"}), nil))
			if protocol == "HTTP/2.0" {
				server.EnableHTTP2 = true
				server.StartTLS()
			} else {
				server.Start()
			}
			defer server.Close()
			defer close(resume)
			client := server.Client()
			client.Timeout = 5 * time.Second
			res, err := client.Get(server.URL + "/agents")
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			buf := make([]byte, len(first))
			if _, err := io.ReadFull(res.Body, buf); err != nil || string(buf) != first ||
				res.Proto != protocol || res.StatusCode != http.StatusOK {
				t.Fatalf("first event: %s %s %q, %v", res.Proto, res.Status, buf, err)
			}
			resume <- struct{}{}
			tail, err := io.ReadAll(res.Body)
			if err != nil || string(tail) != last || len(res.Trailer) != 2 ||
				!slices.Equal(res.Trailer.Values("X-Step"), []string{"one", "two"}) ||
				!slices.Equal(res.Trailer.Values("X-Count"), []string{"2"}) {
				t.Fatalf("end of stream: %q %v, %v", tail, res.Trailer, err)
			}
		})
	}
}
