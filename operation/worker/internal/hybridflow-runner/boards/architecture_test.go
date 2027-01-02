package boards

import (
	"io"
	"net/http"
	"strings"
	"testing"

	coreconfig "kiao/worker/internal/core/config"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
)

// Capture the real request after configuration and endpoint selection, without opening a socket.
type captureEndpoint func(*http.Request) (*http.Response, error)

func (f captureEndpoint) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestArchitectureEndpoints(t *testing.T) {
	for _, c := range []struct{ profile, manager, want string }{
		{"store-only", "", "hybridflow-store GET /agents/sample"},
		{"with-manager", "http://agentic-resource-manager", "agentic-resource-manager GET /agents/sample"},
		{"heartbeat", "http://agentic-resource-manager", "hybridflow-store POST /runners/sample/heartbeat"},
	} {
		t.Run(c.profile, func(t *testing.T) {
			t.Setenv("KIAO_WORKER_HYBRIDFLOW_URL", "http://hybridflow-store")
			t.Setenv("KIAO_AGENTIC_RESOURCE_MANAGER_URL", c.manager)
			t.Setenv("KIAO_WORKER_HYBRIDFLOW_TOKEN", "")
			t.Setenv("KIAO_AGENTIC_RESOURCE_MANAGER_SERVICE_TOKEN", "")
			t.Setenv("KIAO_WORKER_RUNNER_ID", "sample")
			config := runnerconfig.LoadConfig(&coreconfig.Config{})
			client := ConfiguredStore(config)
			var requests []string
			client.Client.Transport = captureEndpoint(func(req *http.Request) (*http.Response, error) {
				request := req.URL.Host + " " + req.Method + " " + req.URL.EscapedPath()
				t.Logf("C020 %s %s://%s", c.profile, req.URL.Scheme, request)
				requests = append(requests, request)
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("{}"))}, nil
			})
			var err error
			if c.profile == "heartbeat" {
				err = client.Heartbeat(config.RunnerID)
			} else {
				_, err = client.Agent("sample")
			}
			if err != nil || len(requests) != 1 || requests[0] != c.want {
				t.Fatalf("got %v, error %v, want %s", requests, err, c.want)
			}
		})
	}
}
