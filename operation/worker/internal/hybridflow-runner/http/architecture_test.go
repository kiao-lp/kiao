package runnerhttp

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	coreconfig "kiao/worker/internal/core/config"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
)

// C-020 joins the input to Vite's rewritten request and the output to the provider's mux.
func TestArchitectureEndpoints(t *testing.T) {
	t.Setenv("KIAO_WORKER_HYBRIDFLOW_URL", "http://hybridflow-store")
	t.Setenv("KIAO_AGENTIC_RESOURCE_MANAGER_URL", "http://agentic-resource-manager")
	t.Setenv("KIAO_WORKER_HYBRIDFLOW_TOKEN", "")
	t.Setenv("KIAO_AGENTIC_RESOURCE_MANAGER_SERVICE_TOKEN", "")
	service := &Service{cfg: runnerconfig.LoadConfig(&coreconfig.Config{})}
	mux := http.NewServeMux()
	for _, route := range service.Routes() {
		mux.HandleFunc(route.Pattern, route.Handler)
	}

	previous := http.DefaultTransport
	defer func() { http.DefaultTransport = previous }()
	for _, c := range []struct{ probe, path string }{
		{"boards-proxy", "/hybridflow-store-api/boards"},
		{"agents-proxy", "/agentic-resources-api/agents"},
	} {
		t.Run(c.probe, func(t *testing.T) {
			in := httptest.NewRequest(http.MethodGet, c.path, nil)
			calls := 0
			http.DefaultTransport = roundTripFunc(func(out *http.Request) (*http.Response, error) {
				calls++
				t.Logf("C020 %s %s://%s %s %s %s %s", c.probe, out.URL.Scheme, out.URL.Host,
					out.Method, out.URL.EscapedPath(), in.Method, in.URL.EscapedPath())
				return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader("{}"))}, nil
			})
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, in)
			if w.Code != http.StatusOK || calls != 1 {
				t.Fatalf("proxy returned %d, captured %d requests", w.Code, calls)
			}
		})
	}
}
