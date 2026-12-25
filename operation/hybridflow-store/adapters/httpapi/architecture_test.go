package httpapi_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"kiao/hybridflow-store/adapters/agentclient"
	"kiao/hybridflow-store/adapters/auth"
	"kiao/hybridflow-store/adapters/httpapi"
	"kiao/hybridflow-store/lib/config"
)

type captureEndpoint func(*http.Request) (*http.Response, error)

func (f captureEndpoint) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// Exercise the proxy branch of the store router, including its configured upstream.
func TestArchitectureEndpoints(t *testing.T) {
	t.Setenv("KIAO_AGENTIC_RESOURCE_MANAGER_URL", "http://agentic-resource-manager")
	t.Setenv("KIAO_AGENTIC_RESOURCE_MANAGER_SERVICE_TOKEN", "")
	cfg := config.Load()
	client, err := agentclient.New(cfg.AgenticURL, cfg.AgenticToken, nil, true)
	if err != nil {
		t.Fatal(err)
	}
	api := httpapi.New(httpapi.Options{AgentAPI: client.Proxy()})
	handler := api.Handler(auth.New(auth.Options{Mode: "debug"}), nil)
	previous := http.DefaultTransport
	defer func() { http.DefaultTransport = previous }()
	calls := 0
	http.DefaultTransport = captureEndpoint(func(req *http.Request) (*http.Response, error) {
		calls++
		t.Logf("C020 store-proxy %s://%s %s %s", req.URL.Scheme, req.URL.Host, req.Method, req.URL.EscapedPath())
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader("{}"))}, nil
	})
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/agents/sample", nil))
	if w.Code != http.StatusOK || calls != 1 {
		t.Fatalf("proxy returned %d, captured %d requests", w.Code, calls)
	}
}
