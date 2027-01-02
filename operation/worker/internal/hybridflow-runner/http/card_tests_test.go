package runnerhttp

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"kiao/worker/internal/core/access"
	coreconfig "kiao/worker/internal/core/config"
)

func TestCardTestCallbackCannotReadBoardOrAttempt(t *testing.T) {
	registry := access.NewTurnTokenRegistry()
	token, err := registry.Issue(access.Identity{User: "owner", CardTest: true}, "conversation/turn")
	if err != nil {
		t.Fatal(err)
	}
	auth := access.NewAuthenticator(&coreconfig.Config{AuthMode: "debug"})
	auth.AcceptTurnTokens(registry)
	service := &Service{}
	router := http.NewServeMux()
	for _, route := range service.Routes() {
		router.HandleFunc(route.Pattern, route.Handler)
	}
	handler := auth.Middleware(router)
	for _, path := range []string{
		"/hybridflow-runner/boards/review",
		"/hybridflow-store-api/boards/review/clipboard",
		"/harnesses/boards/review/flow-nodes/card/tests/example",
		"/hybridflow-runner/boards/review/flow-nodes/card/test-campaigns",
		"/hybridflow-runner/boards/review/flow-nodes/card/test-campaigns/baseline",
		"/hybridflow-runner/boards/review/flow-nodes/card/test-attempts/attempt",
		"/ws/hybridflow-runner",
	} {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		result := httptest.NewRecorder()
		handler.ServeHTTP(result, req)
		if result.Code != http.StatusForbidden {
			t.Errorf("%s returned %d, want 403", path, result.Code)
		}
	}
}
