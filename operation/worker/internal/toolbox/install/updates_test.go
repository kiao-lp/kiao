package install

import (
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestHarnessUpdatesCompareRealVersionsAndReportIndividualFailures(t *testing.T) {
	svc := newTestService(t, nil, nil)
	if _, ok := ClaudeTarget(svc.cfg.Platform()); !ok {
		t.Skip("no Claude Code release for this platform")
	}
	if _, ok := CodexTarget(); !ok {
		t.Skip("no Codex release for this platform")
	}
	host := t.TempDir()
	t.Setenv("PATH", host)
	writeVersionFixture(t, filepath.Join(host, "claude"), "2.9.0 (Claude Code)")
	writeVersionFixture(t, filepath.Join(host, "codex"), "codex-cli 0.10.0-alpha.1")
	claudeURL := claudeReleases + "/latest"
	codexURL := codexReleases + "/latest"
	for _, tc := range []struct {
		name       string
		claudeBody string
		wantClaude ToolboxUpdateDto
	}{
		{name: "newer minor", claudeBody: "2.10.0\n", wantClaude: ToolboxUpdateDto{Version: "2.10.0"}},
		{name: "older release", claudeBody: "2.8.9"},
		{name: "current release", claudeBody: "2.9.0"},
		{name: "invalid response", claudeBody: "2.10.0/not-a-version", wantClaude: ToolboxUpdateDto{CheckFailed: true}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc.releaseClient.Transport = harnessReleaseFixture(func(request *http.Request) (int, string, string) {
				switch request.URL.String() {
				case claudeURL:
					return http.StatusOK, tc.claudeBody, ""
				case codexURL:
					return http.StatusFound, "", codexReleases + "/tag/rust-v0.10.0"
				case codexReleases + "/tag/rust-v0.10.0":
					return http.StatusOK, "", ""
				default:
					return http.StatusNotFound, "", ""
				}
			})
			updates := svc.CheckUpdates(t.Context())
			if got := updates["codex-cli"]; got != (ToolboxUpdateDto{Version: "0.10.0"}) {
				t.Errorf("Codex update = %+v, want 0.10.0 ahead of the prerelease", got)
			}
			if got := updates["claude-cli"]; got != tc.wantClaude {
				t.Errorf("Claude Code update = %+v, want %+v", got, tc.wantClaude)
			}
		})
	}
}

func TestUpdateStagesClaudeBesideTheHostCopyAndKeepsItDisabled(t *testing.T) {
	svc := newTestService(t, nil, nil)
	target, ok := ClaudeTarget(svc.cfg.Platform())
	if !ok {
		t.Skip("no Claude Code release for this platform")
	}
	host := t.TempDir()
	previous := filepath.Join(host, "claude")
	writeVersionFixture(t, previous, "2.9.0 (Claude Code)")
	t.Setenv("PATH", svc.cfg.BinDir()+string(os.PathListSeparator)+host)
	if err := svc.SetRegistered([]string{"claude-cli"}, false); err != nil {
		t.Fatal(err)
	}

	updated := "#!/bin/sh\nprintf '%s\\n' '2.10.0 (Claude Code)'\n"
	base := claudeReleases + "/2.10.0"
	svc.releaseClient.Transport = harnessReleaseFixture(func(request *http.Request) (int, string, string) {
		switch request.URL.String() {
		case claudeReleases + "/latest":
			return http.StatusOK, "2.10.0", ""
		case base + "/manifest.json":
			manifest := fmt.Sprintf(`{"platforms":{%q:{"binary":"claude","checksum":"%x"}}}`, target, sha256.Sum256([]byte(updated)))
			return http.StatusOK, manifest, ""
		case base + "/" + target + "/claude":
			return http.StatusOK, updated, ""
		default:
			return http.StatusNotFound, "", ""
		}
	})

	start := func() *ToolboxJobDto {
		t.Helper()
		job, err := svc.Update("claude-cli")
		if err != nil {
			t.Fatal(err)
		}
		if job.Op != "update" {
			t.Fatalf("job operation = %s, want update", job.Op)
		}
		return job
	}
	job := start()
	if got := waitForHarnessJob(t, svc, job.ID); got.State != JobDone {
		t.Fatalf("update failed: %+v", got)
	}
	row := rowByID(t, svc.State(t.Context()), "claude-cli")
	if row.Version != "2.10.0 (Claude Code)" || row.State != StateInstalled || row.Registered {
		t.Errorf("updated row = %+v, want 2.10.0 installed and disabled", row)
	}
	if got := harnessVersion(t.Context(), previous); got != "2.9.0 (Claude Code)" {
		t.Errorf("external version = %s, want 2.9.0", got)
	}
	if got := svc.CheckUpdates(t.Context())["claude-cli"]; got != (ToolboxUpdateDto{}) {
		t.Errorf("update after installing the latest version = %+v", got)
	}
	job = start()
	if got := waitForHarnessJob(t, svc, job.ID); got.State != JobDone || !strings.Contains(got.Log, "is up to date") {
		t.Errorf("retry of the completed update = %+v, want success", got)
	}
}

func writeVersionFixture(t *testing.T, path string, version string) {
	t.Helper()
	if err := os.WriteFile(path, []byte("#!/bin/sh\nprintf '%s\\n' '"+version+"'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
}

type harnessReleaseFixture func(*http.Request) (status int, body, location string)

func (fixture harnessReleaseFixture) RoundTrip(request *http.Request) (*http.Response, error) {
	status, body, location := fixture(request)
	return &http.Response{
		StatusCode: status, Status: http.StatusText(status), Request: request,
		Header: http.Header{"Location": {location}}, Body: io.NopCloser(strings.NewReader(body)),
	}, nil
}

func waitForHarnessJob(t *testing.T, svc *Service, id string) *ToolboxJobDto {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		job, err := svc.Job(id)
		if err != nil {
			t.Fatal(err)
		}
		if job.State != JobRunning {
			return job
		}
	}
	t.Fatalf("job %s did not finish", id)
	return nil
}
