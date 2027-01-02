package claude

import (
	"errors"
	"fmt"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

type usageTransport func(*http.Request) (*http.Response, error)

func (f usageTransport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func writeClaudeUsageCredential(t *testing.T, path, token string) {
	t.Helper()
	data := fmt.Sprintf(`{"claudeAiOauth":{"accessToken":%q,"expiresAt":%d}}`, token, time.Now().Add(time.Hour).UnixMilli())
	if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestClaudeUsageReprobesWithRenewedCredential(t *testing.T) {
	dir := t.TempDir()
	credentials := filepath.Join(dir, ".credentials.json")
	renewal := filepath.Join(dir, "renewed.json")
	writeClaudeUsageCredential(t, credentials, "test-rejected")
	writeClaudeUsageCredential(t, renewal, "test-renewed")
	if err := os.WriteFile(filepath.Join(dir, "claude"), []byte("#!/bin/sh\n"+
		"cp \"$KIAO_TEST_CLAUDE_RENEWAL\" \"$KIAO_TEST_CLAUDE_CREDENTIALS\"\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("CLAUDE_CODE_OAUTH_TOKEN", "")
	t.Setenv("KIAO_TEST_CLAUDE_RENEWAL", renewal)
	t.Setenv("KIAO_TEST_CLAUDE_CREDENTIALS", credentials)
	var asked []string
	svc := &ClaudeUsageService{CredentialsPath: credentials, Http: &http.Client{Transport: usageTransport(
		func(req *http.Request) (*http.Response, error) {
			asked = append(asked, req.Header.Get("Authorization"))
			status := http.StatusOK
			if asked[len(asked)-1] == "Bearer test-rejected" {
				status = http.StatusUnauthorized
			}
			return &http.Response{StatusCode: status, Body: http.NoBody}, nil
		},
	)}}
	// For the renewed credential the second probe succeeds even though the renewal command's own
	// model call reported a refusal. Another refresh on the same account uses the cache.
	for range 2 {
		if _, err := svc.getUsage(); err != nil {
			t.Fatal(err)
		}
	}
	writeClaudeUsageCredential(t, credentials, "test-new-account")
	if _, err := svc.getUsage(); err != nil {
		t.Fatal(err)
	}
	want := []string{"Bearer test-rejected", "Bearer test-renewed", "Bearer test-new-account"}
	if !slices.Equal(asked, want) {
		t.Fatalf("probe requests = %v, want %v", asked, want)
	}
}

func TestClaudeUsageSuggestsSignInWithoutAStoredSession(t *testing.T) {
	t.Setenv("CLAUDE_CODE_OAUTH_TOKEN", "")
	svc := &ClaudeUsageService{CredentialsPath: filepath.Join(t.TempDir(), ".credentials.json")}
	_, err := svc.getUsage()
	var problem *harnessapi.UsageError
	if !errors.As(err, &problem) || problem.Message != usageSignInHelp {
		t.Fatalf("error = %v, want sign-in guidance", err)
	}
}
