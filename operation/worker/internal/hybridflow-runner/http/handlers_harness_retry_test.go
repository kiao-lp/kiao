package runnerhttp

import (
	"encoding/json"
	"net/http"
	"testing"

	"kiao/worker/internal/hybridflow-runner/assembly"
	"kiao/worker/internal/hybridflow-runner/harnesses"
)

func TestHarnessRetryPreferences(t *testing.T) {
	svc, cfg := newConversationTestServer(t)
	defer svc.hub.Shutdown()
	const path = "/hybridflow-runner/harness-retry/"
	check := func(name string, want bool) {
		t.Helper()
		rec := do(svc, jsonReq(http.MethodGet, path+name, ""))
		var prefs map[string]bool
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &prefs) != nil ||
			len(prefs) != 1 || prefs["retryStalledTurns"] != want || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("read %s: %d %s, want retryStalledTurns=%v", name, rec.Code, rec.Body.String(), want)
		}
	}
	for _, name := range []string{"claude", "codex", "pi", "vibe"} {
		check(name, false)
		rec := do(svc, jsonReq(http.MethodPut, path+name, `{"retryStalledTurns":true}`))
		if rec.Code != http.StatusNoContent {
			t.Fatalf("enable %s: %d %s", name, rec.Code, rec.Body.String())
		}
		check(name, true)
	}
	svc.bindHarnesses(assembly.NewHarnessRegistry(cfg))
	check("codex", true)
	for _, body := range []string{"", "{}", "null", `{"retryStalledTurns":null}`, `{"retryStalledTurns":1}`, `{"retryStalledTurns":"false"}`} {
		if rec := do(svc, jsonReq(http.MethodPut, path+"codex", body)); rec.Code != http.StatusBadRequest {
			t.Fatalf("invalid settings %s: %d", body, rec.Code)
		}
	}
	check("codex", true)
	if rec := do(svc, jsonReq(http.MethodPut, "/harnesses/harness-retry/codex", `{"retryStalledTurns":false}`)); rec.Code != http.StatusNoContent {
		t.Fatalf("disable Codex: %d %s", rec.Code, rec.Body.String())
	}
	check("codex", false)
	check("pi", true)
	svc.harnesses.Gate = gateFunc(func(name string) bool { return name != harnesses.HarnessPi })
	for _, name := range []string{"pi", "muse", "unknown", "pi%2Fother"} {
		for _, method := range []string{http.MethodGet, http.MethodPut} {
			rec := do(svc, jsonReq(method, path+name, `{"retryStalledTurns":true}`))
			if rec.Code != http.StatusNotFound {
				t.Errorf("%s %s returned %d", method, name, rec.Code)
			}
		}
	}
}
