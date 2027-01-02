package vibe

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kiao/worker/internal/core/credentials"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	turntrace "kiao/worker/internal/hybridflow-runner/conversations/trace"
	api "kiao/worker/internal/hybridflow-runner/harnesses"
)

func expireSession(t *testing.T, h *Harness, field string) {
	t.Helper()
	expired := fixtureSession(t)
	prefix := `\"` + field + `\":`
	expired.Secret = strings.Replace(expired.Secret, prefix+"4102444800", prefix+"1", 1)
	if expired == fixtureSession(t) {
		t.Fatal("expiry field missing from fixture")
	}
	if err := h.cfg.Credentials.Put(runnerconfig.VibeCredential, expired); err != nil {
		t.Fatal(err)
	}
}

func checkRenewal(t *testing.T, h *Harness) {
	t.Helper()
	session, ok := runnerconfig.ParseVibeSession(h.cfg.Credentials.Values(runnerconfig.VibeCredential).Secret)
	if !ok || session.Access != "fresh-access" || session.ID != "fresh-id" || session.Refresh != "fresh-refresh" {
		t.Error("the worker did not save the complete rotated session")
	}
}

func TestConcurrentTurnsRenewOnceBeforeCopyingSession(t *testing.T) {
	for _, field := range []string{"expires_at", "id_token_expires_at"} {
		t.Run(field, func(t *testing.T) {
			h := appServerFixture(t)
			expireSession(t, h, field)
			const count = 4
			results := make(chan error, count)
			for range count {
				go func() {
					home, err := newTurnHome(h.cfg, nil)
					if err == nil {
						data, readErr := os.ReadFile(filepath.Join(home.dir, runnerconfig.VibeTokensFile))
						if !strings.Contains(string(data), "fresh-refresh") {
							err = fmt.Errorf("turn did not receive the renewed session (read error %v)", readErr)
						}
						home.close()
					}
					results <- err
				}()
			}
			for range count {
				if err := <-results; err != nil {
					t.Error(err)
				}
			}
			checkRenewal(t, h)
			log, _ := os.ReadFile(os.Getenv("KIAO_TEST_VIBE_LOG"))
			if n := strings.Count(string(log), "account/read"); n != 1 {
				t.Errorf("got %d account probes, want one", n)
			}
		})
	}
}

func TestRenewalKeepsCatalogueAvailable(t *testing.T) {
	h := appServerFixture(t)
	expireSession(t, h, "id_token_expires_at")
	if opts := h.Options(); len(opts.Models) == 0 {
		t.Error("the first catalogue read lost its result when Vibe renewed the session")
	}
	checkRenewal(t, h)
}

func TestVibeTurnUsesAndRedactsRenewedSession(t *testing.T) {
	h := appServerFixture(t)
	expireSession(t, h, "id_token_expires_at")
	t.Setenv("KIAO_TEST_VIBE_REQUIRE_SESSION", "1")
	t.Setenv("KIAO_TEST_VIBE_EXPECT_ID", "fresh-id")
	work := t.TempDir()
	file, err := os.CreateTemp(t.TempDir(), "trace")
	if err != nil {
		t.Fatal(err)
	}
	trace := turntrace.NewTurnTrace(file, true, nil)
	defer trace.Close()
	run := api.HarnessRun{WorkingDirectory: work, DCMSRoot: work, Prompt: "Hello", PermissionMode: "manual", Trace: trace}
	done := runFixture(t, h, run, func(_ api.HarnessDriver, e api.HarnessEvent) {
		if e.Kind == api.EventFailure {
			t.Error(e.Message)
		}
	})
	if done.ExitCode != 0 {
		t.Fatal("ACP did not receive a fresh ID token")
	}
	trace.Note("fresh-access fresh-refresh fresh-id")
	trace.Close()
	data, err := os.ReadFile(file.Name())
	if err != nil || strings.Count(string(data), turntrace.TraceRedaction) < 3 || strings.Contains(string(data), "fresh-") {
		t.Fatal("renewed credentials were not redacted")
	}
}

func TestRenewalAtAccountReadIsImmediatelyReusable(t *testing.T) {
	h := appServerFixture(t)
	expireSession(t, h, "expires_at")
	if _, err := h.RefreshUsage(); err != nil {
		t.Fatal(err)
	}
	checkRenewal(t, h)
}

func TestStatusRenewsOnlyWhenPossible(t *testing.T) {
	h := appServerFixture(t)
	expireSession(t, h, "expires_at")
	if status, err := h.AuthStatus(); err != nil || !status.LoggedIn {
		t.Fatalf("status after renewal %+v, %v", status, err)
	}
	checkRenewal(t, h)
	expireSession(t, h, "expires_at")
	noRefresh := h.cfg.Credentials.Values(runnerconfig.VibeCredential)
	noRefresh.Secret = strings.Replace(noRefresh.Secret, "fixture-refresh", "", 1)
	if err := h.cfg.Credentials.Put(runnerconfig.VibeCredential, noRefresh); err != nil {
		t.Fatal(err)
	}
	if status, err := h.AuthStatus(); err != nil || status.LoggedIn {
		t.Fatal("an expired session without a refresh token must ask for sign-in", err)
	}
	for _, session := range []credentials.Values{fixtureSession(t), {}, {Secret: "legacy-key"}} {
		if err := h.cfg.Credentials.Put(runnerconfig.VibeCredential, session); err != nil {
			t.Fatal(err)
		}
		if _, err := h.AuthStatus(); err != nil {
			t.Fatal(err)
		}
	}
	log, _ := os.ReadFile(os.Getenv("KIAO_TEST_VIBE_LOG"))
	if n := strings.Count(string(log), "account/read"); n != 1 {
		t.Fatalf("got %d account probes, want one", n)
	}
}

func TestVibeRenewalWindow(t *testing.T) {
	now := time.Unix(1000, 0)
	for _, test := range []struct {
		access, id float64
		want       bool
	}{
		{1030.5, 1030.5, false},
		{1030, 1100, true},
		{1100, 1030, true},
		{1100, 0, true},
	} {
		if renewalDue(runnerconfig.VibeTokens{Expires: test.access, IDExpires: test.id}, now) != test.want {
			t.Errorf("wrong renewal decision for access=%g, id=%g", test.access, test.id)
		}
	}
}

func TestVibeRenewalDoesNotDependOnQuota(t *testing.T) {
	h := appServerFixture(t)
	expireSession(t, h, "id_token_expires_at")
	t.Setenv("KIAO_TEST_VIBE_ACCOUNT", `{"status":"unavailable"}`)
	home, err := newTurnHome(h.cfg, nil)
	if err != nil {
		t.Fatal(err)
	}
	home.close()
	checkRenewal(t, h)
	if _, err := h.RefreshUsage(); err == nil {
		t.Fatal("quota must still be reported as unavailable")
	}
}

func TestVibeUnavailableAccountLeavesLocalModelsUsable(t *testing.T) {
	h := appServerFixture(t)
	expireSession(t, h, "id_token_expires_at")
	before := h.cfg.Credentials.Values(runnerconfig.VibeCredential)
	t.Setenv("KIAO_TEST_VIBE_OFFLINE", "1")
	t.Setenv("KIAO_TEST_VIBE_ACCOUNT", `{"status":"unavailable"}`)
	t.Setenv("KIAO_TEST_VIBE_LOCAL_VIEW", `{"models":[{"alias":"local"}]}`)
	if _, err := h.AuthStatus(); err == nil {
		t.Fatal("an unavailable account must not be reported as signed out or signed in")
	}
	config := `[[providers]]
name = "local"
api_base = "http://127.0.0.1:8000"
[models.local]
provider = "local"
`
	if err := os.WriteFile(filepath.Join(runnerconfig.VibeSourceHome(), "config.toml"), []byte(config), 0600); err != nil {
		t.Fatal(err)
	}
	if h.Options().DefaultModel != "local" {
		t.Fatal("lost the local model catalogue")
	}
	home, err := stageHome(h.cfg, api.HarnessRun{Model: "local"})
	if err != nil {
		t.Fatal(err)
	}
	defer home.close()
	if _, err := os.Stat(filepath.Join(home.dir, runnerconfig.VibeTokensFile)); !os.IsNotExist(err) {
		t.Fatal("local provider received Mistral credentials")
	}
	if h.cfg.Credentials.Values(runnerconfig.VibeCredential) != before {
		t.Fatal("a failed attempt changed the saved session")
	}
	t.Setenv("KIAO_TEST_VIBE_OFFLINE", "")
	if status, err := h.AuthStatus(); err != nil || !status.LoggedIn {
		t.Fatal("the session did not recover on retry", err)
	}
}

func TestVibeRejectedRenewal(t *testing.T) {
	h := appServerFixture(t)
	expireSession(t, h, "expires_at")
	t.Setenv("KIAO_TEST_VIBE_NOAUTH", "1")
	if status, err := h.AuthStatus(); err != nil || status.LoggedIn || !status.LoginEnabled {
		t.Fatalf("unexpected status %+v, %v", status, err)
	}
	if _, err := newTurnHome(h.cfg, nil); !errors.Is(err, errAuth) {
		t.Fatalf("expected the sign-in instruction without provider details, got %v", err)
	}
	if left, _ := filepath.Glob(filepath.Join(h.cfg.Native.Directory(), "kiao-vibe-turn-*")); len(left) != 0 {
		t.Fatal("a failed renewal left a credential copy")
	}
}

func TestVibeAccountResponseCannotSubstituteForFreshTokens(t *testing.T) {
	h := appServerFixture(t)
	expireSession(t, h, "id_token_expires_at")
	t.Setenv("KIAO_TEST_VIBE_OFFLINE", "1")
	before := h.cfg.Credentials.Values(runnerconfig.VibeCredential)
	if _, err := newTurnHome(h.cfg, nil); err == nil || errors.Is(err, errAuth) {
		t.Fatal("a ready account with stale tokens must report a failed renewal")
	}
	if h.cfg.Credentials.Values(runnerconfig.VibeCredential) != before {
		t.Fatal("lost the refresh token after a failed renewal")
	}
}

func TestVibeRefreshWaitHonoursCancellation(t *testing.T) {
	dir := t.TempDir()
	release, err := lockRenewal(t.Context(), dir)
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := lockRenewal(ctx, dir); !errors.Is(err, context.Canceled) {
		t.Fatalf("blocked refresh returned %v", err)
	}
}
