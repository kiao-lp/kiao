package runnerhttp

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/core/containerexec"
)

const containerProfilesURL = "/hybridflow-runner/container-profiles"

func TestContainerProfileManagement(t *testing.T) {
	s, cfg := newConversationTestServer(t)
	cfg.Containers = &containerexec.Executor{StatePath: cfg.StatePath,
		Transports: map[string]containerexec.Transport{containerexec.ResponsesTransport: containerexec.Responses{}}}
	stateFile := filepath.Join(cfg.StatePath, containerexec.ProfileFile)
	legacy := `{"id":"legacy","image":"` + testScriptImage + `","mounts":[{"folder":"reports","access":"ro"}]}`
	if err := os.WriteFile(stateFile, []byte(`{"version":1,"profiles":[`+legacy+`]}`), 0600); err != nil {
		t.Fatal(err)
	}
	profiles := func() []containerexec.ProfileEntry {
		t.Helper()
		rec := do(s, httptest.NewRequest(http.MethodGet, containerProfilesURL+"?view=details", nil))
		var doc struct{ Profiles []containerexec.ProfileEntry }
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &doc) != nil {
			t.Fatalf("list details: %d %s", rec.Code, rec.Body.String())
		}
		return doc.Profiles
	}
	original := profiles()[0]
	newProfile := `{"id":"review","image":"` + testScriptImage + `", "channels":[{
		"transport":"codex-responses","destination":"https://api.openai.com","resource":"/v1/responses","operation":"POST","credential":"CODEX_RESPONSES_KEY"}]}`
	withMounts := func(mounts string) string {
		return strings.Replace(newProfile, `"channels":`, `"mounts":[`+mounts+`],"channels":`, 1)
	}
	for _, tc := range []struct{ body, field, help string }{
		{strings.Replace(newProfile, testScriptImage, "alpine:latest", 1), "image", "SHA-256"},
		{strings.Replace(newProfile, "codex-responses", "unknown", 1), "channels.0", "channel transport"},
		{withMounts(`{"source":"../private","target":"/workspace/data","access":"ro"}`), "mounts.0.source", "starting with /"},
		{withMounts(`{"source":"/../private","target":"/workspace/data","access":"ro"}`), "mounts.0.source", ".. path components"},
		{withMounts(`{"source":"/data","target":"/workspace/nested/data","access":"ro"}`), "mounts.0.target", "/workspace/project"},
		{withMounts(`{"source":"/data","target":"/workspace/a b","access":"ro"}`), "mounts.0.target", "ASCII letter or digit"},
		{withMounts(`{"source":"/data","target":"/workspace/data","access":"read"}`), "mounts.0.access", "Read-only or Read-write"},
		{withMounts(`{"folder":"work/data","access":"ro"}`), "mounts.0.folder", "one name such as reports"},
		{withMounts(`{"source":"/data","target":"/workspace/data","access":"ro"},{"folder":"data","access":"ro"}`), "mounts.1.folder", "Mount 1 already uses /workspace/data"},
		{withMounts(`{"source":"/data","target":"/workspace","access":"ro"},{"folder":"reports","access":"ro"}`), "mounts.1.folder", "covers the entire workspace"},
		{withMounts(`{"source":"/data","target":"/workspace/data","access":"ro"},{"source":"/reports","target":"/workspace","access":"rw"}`), "mounts.1.target", "covers the entire workspace"},
		{newProfile + `{}`, "", "known fields"},
	} {
		rec := do(s, jsonReq(http.MethodPost, containerProfilesURL, tc.body))
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), tc.help) {
			t.Fatalf("invalid profile: %d %s, want 400 for %q", rec.Code, rec.Body.String(), tc.field)
		}
		if tc.field != "" {
			var issue map[string]string
			if err := json.Unmarshal(rec.Body.Bytes(), &issue); err != nil || issue["field"] != tc.field {
				t.Fatalf("invalid profile: %s, want field %q", rec.Body.String(), tc.field)
			}
		}
	}
	if got := profiles(); !reflect.DeepEqual(got, []containerexec.ProfileEntry{original}) {
		t.Fatalf("invalid writes changed the profile document: %+v", got)
	}
	created := do(s, jsonReq(http.MethodPost, containerProfilesURL, newProfile))
	var entry containerexec.ProfileEntry
	if created.Code != http.StatusCreated || json.Unmarshal(created.Body.Bytes(), &entry) != nil || entry.Revision == "" {
		t.Fatalf("create: %d %s", created.Code, created.Body.String())
	}
	if rec := do(s, jsonReq(http.MethodPost, containerProfilesURL, newProfile)); rec.Code != http.StatusConflict {
		t.Fatalf("duplicate: %d %s", rec.Code, rec.Body.String())
	}
	for query, want := range map[string]string{"": `["legacy","review"]`, "?harness=codex": `["review"]`} {
		rec := do(s, httptest.NewRequest(http.MethodGet, containerProfilesURL+query, nil))
		if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != want {
			t.Fatalf("selectable profiles %s: %d %s", query, rec.Code, rec.Body.String())
		}
	}

	itemURL := containerProfilesURL + "/review"
	if rec := do(s, jsonReq(http.MethodDelete, itemURL, "")); rec.Code != http.StatusPreconditionRequired {
		t.Fatalf("unconditional delete: %d %s", rec.Code, rec.Body.String())
	}
	updates := make(chan int, 2)
	for _, seconds := range []int{60, 90} {
		go func() {
			body := strings.Replace(newProfile, `"channels":`, `"turnTimeoutSeconds":`+strconv.Itoa(seconds)+`,"channels":`, 1)
			req := jsonReq(http.MethodPut, itemURL, body)
			req.Header.Set("If-Match", strconv.Quote(entry.Revision))
			updates <- do(s, req).Code
		}()
	}
	statuses := make(map[int]int)
	statuses[<-updates]++
	statuses[<-updates]++
	if statuses[http.StatusOK] != 1 || statuses[http.StatusPreconditionFailed] != 1 {
		t.Fatalf("updates with the same revision: %v", statuses)
	}
	saved := profiles()
	if len(saved) != 2 || !reflect.DeepEqual(saved[0], original) || saved[1].Revision == entry.Revision || saved[1].Profile.TurnTimeoutSeconds == 0 {
		t.Fatalf("update did not preserve the other profile: %+v", saved)
	}
	deleteAt := func(revision string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodDelete, itemURL, nil)
		req.Header.Set("If-Match", strconv.Quote(revision))
		return do(s, req)
	}
	if rec := deleteAt(entry.Revision); rec.Code != http.StatusPreconditionFailed {
		t.Fatalf("stale delete: %d %s", rec.Code, rec.Body.String())
	}
	if rec := deleteAt(saved[1].Revision); rec.Code != http.StatusNoContent {
		t.Fatalf("delete: %d %s", rec.Code, rec.Body.String())
	}
	if _, err := cfg.Containers.Revision("review"); err == nil {
		t.Fatal("the runner can still resolve the deleted profile")
	}
	if got := profiles(); !reflect.DeepEqual(got, []containerexec.ProfileEntry{original}) {
		t.Fatalf("delete changed the other profile: %+v", got)
	}

	broken := []byte(`{"version":2,"profiles":[]}`)
	if err := os.WriteFile(stateFile, broken, 0600); err != nil {
		t.Fatal(err)
	}
	if rec := do(s, jsonReq(http.MethodPost, containerProfilesURL, newProfile)); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("write to malformed document: %d %s", rec.Code, rec.Body.String())
	}
	if body, err := os.ReadFile(stateFile); err != nil || string(body) != string(broken) {
		t.Fatalf("malformed file changed: %s (%v)", body, err)
	}
}

func TestContainerProfileManagementRejectsTurnTokens(t *testing.T) {
	s, cfg := newConversationTestServer(t)
	cfg.Containers = &containerexec.Executor{StatePath: cfg.StatePath}
	s.turnTokens = access.NewTurnTokenRegistry()
	turn, err := s.turnTokens.Issue(access.Identity{User: "owner", Roles: access.RequiredRole}, "test/turn")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ method, suffix string }{
		{http.MethodGet, "?view=details"}, {http.MethodPost, ""}, {http.MethodPut, "/existing"}, {http.MethodDelete, "/existing"},
		{http.MethodPost, "/existing/terminals"},
	} {
		req := httptest.NewRequest(tc.method, containerProfilesURL+tc.suffix, nil)
		req.Header.Set("Authorization", "Bearer "+turn)
		rec := do(s, req)
		if rec.Code != http.StatusForbidden {
			t.Errorf("%s %s: %d %s", tc.method, req.URL, rec.Code, rec.Body.String())
		}
	}
}
