package httpapi_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kiao/agentic-resource-manager/adapters/apm"
	"kiao/agentic-resource-manager/adapters/filesystem"
	"kiao/agentic-resource-manager/adapters/gitcli"
	"kiao/agentic-resource-manager/adapters/httpapi"
	"kiao/agentic-resource-manager/core/services"
)

type agentIdentity struct{}

func (agentIdentity) Now() time.Time { return time.Unix(1, 0).UTC() }
func (agentIdentity) NewID() string  { return "reviewer-id" }

func TestLegacyAgentWritesPreserveCompatibility(t *testing.T) {
	store := filesystem.New(t.TempDir(), gitcli.Controller{}, nil, nil)
	handler := httpapi.API{Agents: services.NewAgents(store, agentIdentity{}, agentIdentity{})}.Handler()
	write := func(method, path, body string) *httptest.ResponseRecorder {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequestWithContext(t.Context(), method, path, strings.NewReader(body)))
		return response
	}
	created := write(http.MethodPost, "/agents", `{"name":"Reviewer","harness":"pi","model":"legacy","profileId":"old","effort":"high"}`)
	if created.Code != http.StatusCreated || !strings.Contains(created.Body.String(), `"harnesses":["pi"]`) {
		t.Fatalf("create = %d: %s", created.Code, created.Body)
	}
	for _, field := range []string{`"harness":`, `"model":`, `"profileId":`, `"effort":`} {
		if strings.Contains(created.Body.String(), field) {
			t.Fatalf("response contains retired field %s: %s", field, created.Body)
		}
	}
	path := "/agents/reviewer-id"
	updated := write(http.MethodPatch, path, `{"description":"Review Go","harness":"codex","model":"other"}`)
	if updated.Code != http.StatusOK || !strings.Contains(updated.Body.String(), `"description":"Review Go"`) ||
		!strings.Contains(updated.Body.String(), `"harnesses":["pi"]`) {
		t.Fatalf("patch = %d: %s", updated.Code, updated.Body)
	}
	obsolete := write(http.MethodPatch, path, `{"effort":"high"}`)
	if obsolete.Code != http.StatusBadRequest || !strings.Contains(obsolete.Body.String(), "Choose execution settings on the task or conversation") {
		t.Fatalf("obsolete patch = %d: %s", obsolete.Code, obsolete.Body)
	}
}

func TestResourceFileRejectsInvalidJSONBeforeWriting(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "mcp-example"), 0755); err != nil {
		t.Fatal(err)
	}
	store := filesystem.New(root, nil, nil, nil)
	handler := httpapi.API{Resources: services.NewAgenticResources(store)}.Handler()
	create := func(body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/agentic-resources/mcp-example/file", strings.NewReader(body)))
		return w
	}
	for _, tc := range []struct{ body, hint string }{
		{`{"path":"note.txt","content":`, "request body"},
		{`{"path":"note.txt","content":false}`, "content"},
		{`{"path":"note.txt","content":false,"binary":7,"revision":true}`, "request body"},
	} {
		w := create(tc.body)
		var reply struct{ Error string }
		if w.Code != http.StatusBadRequest || w.Header().Get("Content-Type") != "application/json" ||
			json.Unmarshal(w.Body.Bytes(), &reply) != nil || !strings.Contains(reply.Error, tc.hint) {
			t.Fatalf("invalid file: %d %v %s", w.Code, w.Header(), w.Body)
		}
	}
	// A partial write would make this create-only request conflict.
	w := create(`{"path":"note.txt","content":"Résumé"}`)
	var file struct{ Path, Content, Revision string }
	if w.Code != http.StatusCreated || json.Unmarshal(w.Body.Bytes(), &file) != nil ||
		file.Path != "note.txt" || file.Content != "Résumé" || file.Revision == "" {
		t.Fatalf("create: %d %s", w.Code, w.Body)
	}
}

func TestResourceMultipartUpdateAndDownload(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "mcp-example"), 0755); err != nil {
		t.Fatal(err)
	}
	store := filesystem.New(root, nil, nil, nil)
	handler := httpapi.API{Resources: services.NewAgenticResources(store)}.Handler()
	const files = "/agentic-resources/mcp-example/files/"
	const content = "Résumé · 日本語\n"
	query := "?path=" + url.QueryEscape("pièces/旅.txt")
	// The resource path comes from the query, independently of the browser's filename.
	body := "--part\r\nContent-Disposition: form-data; name=\"file\"; filename*=UTF-8''%C3%A9.txt\r\n" +
		"Content-Type: text/plain; charset=utf-8\r\n\r\n" + content + "\r\n--part--\r\n"
	req := httptest.NewRequest(http.MethodPut, files+"update"+query, strings.NewReader(body))
	req.Header.Set("Content-Type", `multipart/form-data; boundary="part"`)
	written := httptest.NewRecorder()
	handler.ServeHTTP(written, req)
	if written.Code != http.StatusNoContent || written.Header().Get("ETag") == "" {
		t.Fatalf("update: %d %s", written.Code, written.Body)
	}
	read := httptest.NewRecorder()
	handler.ServeHTTP(read, httptest.NewRequest(http.MethodGet, files+"getFile"+query+"&revision=1", nil))
	if read.Code != http.StatusOK || read.Body.String() != content || read.Header().Get("ETag") != written.Header().Get("ETag") {
		t.Fatalf("download: %d %v %q", read.Code, read.Header(), read.Body)
	}
}

func installFailure(t *testing.T, ctx context.Context, script string) string {
	t.Helper()
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "mcp-example"), 0755); err != nil {
		t.Fatal(err)
	}
	binary := filepath.Join(t.TempDir(), "apm")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\n"+script), 0755); err != nil {
		t.Fatal(err)
	}
	store := filesystem.New(root, nil, apm.Compiler{Binary: binary}, nil)
	handler := httpapi.API{Resources: services.NewAgenticResources(store)}.Handler()
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequestWithContext(ctx, http.MethodPost, "/agentic-resources/mcp-example/install", strings.NewReader(`{}`)))
	if response.Code != http.StatusInternalServerError {
		t.Fatalf("install returned %d: %s", response.Code, response.Body)
	}
	var result struct{ Error string }
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	return result.Error
}

func TestInstallExplainsMissingAPMDependency(t *testing.T) {
	message := installFailure(t, t.Context(), `
cat >&2 <<'EOF'
[>] Resolving dependencies...
[x] Local package path does not exist: ./missing-skill. Restore the source or correct the dependency path.
fatal: could not access https://owner:test-token@example.com/resource.git
[x] Install failed after 0.1s.
EOF
exit 1
`)
	if message != `APM could not find the local dependency "./missing-skill". Restore it or correct its path in apm.yml.` {
		t.Fatalf("unexpected diagnostic: %q", message)
	}
}

func TestInstallNamesTheDependencyWithRejectedGitAccess(t *testing.T) {
	message := installFailure(t, t.Context(), `
cat >&2 <<'EOF'
  Failed to resolve transitive dep example/skill-x (via example/agent): Failed to clone
fatal: Authentication failed for 'https://owner:test-token@example.com/example/skill-x.git'
EOF
exit 1
`)
	want := `APM could not authenticate to dependency "example/skill-x". Check the resource manager's Git access to the repository or the bundled copy of its locked commit.`
	if message != want {
		t.Fatalf("unexpected diagnostic: %q", message)
	}
}

func TestInstallTimeoutReportsTheLastDependency(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	started := time.Now()
	message := installFailure(t, ctx, `
printf '%s\n' '[>] Resolving example/skill-first...' '[>] Resolving example/skill-slow...'
printf '%s\n' 'https://owner:test-token@example.com/example/skill-slow.git' >&2
sleep 10
`)
	if time.Since(started) > 3*time.Second {
		t.Fatal("timeout waited for the child process")
	}
	if !strings.HasPrefix(message, "APM install timed out after ") ||
		!strings.HasSuffix(message, `APM last reported resolving dependency "example/skill-slow".`) ||
		strings.Contains(message, "test-token") {
		t.Fatalf("unexpected diagnostic: %q", message)
	}
}

func TestInstallReportsUnderlyingFailureInsteadOfTransactionSummary(t *testing.T) {
	message := installFailure(t, t.Context(), `
printf '%s\n' 'Phase: resolve -> 0.5s' '[x] Unsupported package format 17' 'error: Authorization: Bearer hide-me' '[x] Installation failed with 1 error(s) in 0.8s.'
exit 7
`)
	if !strings.Contains(message, "Unsupported package format 17") || !strings.Contains(message, "status 7") ||
		!strings.Contains(message, "resolve") || strings.Contains(message, "hide-me") {
		t.Fatalf("unexpected diagnostic: %q", message)
	}
}

func TestInstallSelectsGitCauseForTheRightDependency(t *testing.T) {
	message := installFailure(t, t.Context(), `
printf '%s\n' 'Failed to download dependency' 'example/first: Failed to clone via Git URL rewrite (file).' 'The configured local Git mirror failed. Last error:' 'fatal: Remote branch v1.2.0 not found in upstream origin' 'Failed to download dependency example/second: Authentication failed'
exit 1
`)
	if !strings.Contains(message, "example/first") || !strings.Contains(message, "requested revision") || strings.Contains(message, "authenticate") {
		t.Fatalf("unexpected diagnostic: %q", message)
	}
}

func TestInstallKeepsAnUnrecognizedDownloadReason(t *testing.T) {
	message := installFailure(t, t.Context(), "echo 'Failed to download dependency example/skill: index pack checksum mismatch' >&2\nexit 1")
	if !strings.Contains(message, "example/skill") || !strings.Contains(message, "index pack checksum mismatch") {
		t.Fatalf("lost the nested download diagnostic: %q", message)
	}
}
