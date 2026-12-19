package vibe

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	coreconfig "kiao/worker/internal/core/config"
	"kiao/worker/internal/core/credentials"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	api "kiao/worker/internal/hybridflow-runner/harnesses"
	pkgLogin "kiao/worker/internal/hybridflow-runner/harnesses/login"
)

// appServerFixture points PATH at the fixture binaries and enables browser sign-in.
func appServerFixture(t *testing.T) *Harness {
	t.Helper()
	home := t.TempDir()
	bin, err := filepath.Abs("testdata")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
	t.Setenv("VIBE_HOME", home)
	t.Setenv("MISTRAL_API_KEY", "ignored")
	t.Setenv("VIBE_AUTH_MECHANISM", "api_key")
	t.Setenv("VIBE_TOKEN_STORE", "keyring")
	t.Setenv("KIAO_TEST_VIBE_LOG", filepath.Join(home, "requests.jsonl"))
	return New(vibeConfig(t))
}

func vibeConfig(t *testing.T) *runnerconfig.Config {
	t.Helper()
	t.Setenv("KIAO_WORKER_NATIVE_CREDENTIALS", "")
	t.Setenv("KIAO_WORKER_CREDENTIALS_RUNTIME_PATH", "")
	root := t.TempDir()
	vault, err := credentials.Open(root, filepath.Join(t.TempDir(), "vault"), "")
	if err != nil {
		t.Fatal(err)
	}
	cfg := &runnerconfig.Config{Config: &coreconfig.Config{StatePath: t.TempDir(), DCMSRoot: root}, Credentials: vault,
		ClaudeDisabled: true, CodexDisabled: true, MuseDisabled: true, VibeLoginEnabled: true}
	native, err := cfg.StartNativeCredentials()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(native.Close)
	return cfg
}

func fixtureSession(t *testing.T) credentials.Values {
	t.Helper()
	data, err := os.ReadFile("testdata/oidc_tokens.json")
	if err != nil {
		t.Fatal(err)
	}
	return credentials.Values{Secret: strings.TrimSpace(string(data))}
}

func TestDeviceLoginFlow(t *testing.T) {
	h := appServerFixture(t)
	if !h.DeviceLoginEnabled() {
		t.Fatal("device login should be enabled")
	}
	url, code, err := h.DeviceLoginStart()
	if err != nil {
		t.Fatal(err)
	}
	if url != "https://console.mistral.ai/device?user_code=ABCD-1234" || code != "ABCD-1234" {
		t.Fatalf("unexpected page %q code %q", url, code)
	}
	pending, ok, _, err := h.DeviceLoginStatus()
	if err != nil || !pending || ok {
		t.Fatalf("first status pending=%v ok=%v err=%v", pending, ok, err)
	}
	pending, ok, message, err := h.DeviceLoginStatus()
	if err != nil || pending || !ok || message != "Signed in." {
		t.Fatalf("final status pending=%v ok=%v message=%q err=%v", pending, ok, message, err)
	}
	// The HTTP handler captures the native session before acknowledging the login.
	if err := h.cfg.Native.Capture("vibe"); err != nil {
		t.Fatal(err)
	}
	if h.cfg.Credentials.Values(runnerconfig.VibeCredential) != fixtureSession(t) {
		t.Fatal("browser session was not persisted")
	}
	status, err := h.AuthStatus()
	if err != nil || !status.LoggedIn || status.AuthMethod != "cli_oidc" {
		t.Fatalf("browser session status %+v, %v", status, err)
	}
	t.Setenv("KIAO_TEST_VIBE_REQUIRE_SESSION", "1")
	work := t.TempDir()
	run := api.HarnessRun{WorkingDirectory: work, DCMSRoot: work, Prompt: "Hello", PermissionMode: "manual"}
	done := runFixture(t, h, run, func(_ api.HarnessDriver, e api.HarnessEvent) {
		if e.Kind == api.EventFailure {
			t.Error(e.Message)
		}
	})
	if done.ExitCode != 0 || !strings.Contains(h.cfg.Credentials.Values(runnerconfig.VibeCredential).Secret, "renewed-refresh") {
		t.Fatal("the turn did not use and renew the browser session")
	}
	// A finished wait is consumed: a later status has nothing in flight.
	if _, _, _, err := h.DeviceLoginStatus(); !errors.Is(err, pkgLogin.ErrNoLoginInFlight) {
		t.Fatalf("expected no login in flight, got %v", err)
	}
}

func TestDeviceLoginCancelAndFailure(t *testing.T) {
	h := appServerFixture(t)
	if h.DeviceLoginCancel() {
		t.Fatal("cancel with nothing in flight should report false")
	}
	if _, _, err := h.DeviceLoginStart(); err != nil {
		t.Fatal(err)
	}
	if !h.DeviceLoginCancel() {
		t.Fatal("cancel should report an in-flight sign-in")
	}
	if _, _, _, err := h.DeviceLoginStatus(); !errors.Is(err, pkgLogin.ErrNoLoginInFlight) {
		t.Fatalf("expected no login in flight after cancel, got %v", err)
	}

	t.Setenv("KIAO_TEST_VIBE_OIDC_STATUSES", `["failed"]`)
	t.Setenv("KIAO_TEST_VIBE_OIDC_DETAIL", "expired")
	if _, _, err := h.DeviceLoginStart(); err == nil || err.Error() == "" {
		t.Fatalf("a failed attempt should surface an error, got %v", err)
	}

	t.Setenv("KIAO_TEST_VIBE_OIDC", "off")
	if _, _, err := h.DeviceLoginStart(); err == nil {
		t.Fatal("a disabled OIDC flow should fail at start")
	}
}

func TestAuthStatus(t *testing.T) {
	h := appServerFixture(t)
	if err := h.cfg.Credentials.Put(runnerconfig.VibeCredential, credentials.Values{Secret: "legacy-key"}); err != nil {
		t.Fatal(err)
	}
	t.Setenv("KIAO_TEST_VIBE_STATUS", `{"hasApiKey": true, "activeCredentialSource": "process_env", "supportsBrowserSignIn": true, "oidcEnabled": true}`)
	status, err := h.AuthStatus()
	if err != nil {
		t.Fatal(err)
	}
	if status.LoggedIn || status.AuthMethod != "" || !status.LoginEnabled {
		t.Fatalf("unexpected status %+v", status)
	}

	t.Setenv("KIAO_TEST_VIBE_STATUS", `{"hasApiKey": false, "activeCredentialSource": "cli_oidc", "supportsBrowserSignIn": true, "oidcEnabled": true}`)
	status, err = h.AuthStatus()
	if err != nil {
		t.Fatal(err)
	}
	if !status.LoggedIn || status.AuthMethod != "cli_oidc" {
		t.Fatalf("an OIDC session should read as signed in: %+v", status)
	}

	h.login.Enabled = false
	t.Setenv("KIAO_TEST_VIBE_STATUS", `{"hasApiKey": false, "activeCredentialSource": "", "supportsBrowserSignIn": true, "oidcEnabled": true}`)
	status, err = h.AuthStatus()
	if err != nil {
		t.Fatal(err)
	}
	if status.LoggedIn || status.LoginEnabled {
		t.Fatalf("a signed-out host with login disabled should report neither: %+v", status)
	}
}

func TestUsageBudget(t *testing.T) {
	h := appServerFixture(t)
	if err := h.cfg.Credentials.Put(runnerconfig.VibeCredential, fixtureSession(t)); err != nil {
		t.Fatal(err)
	}
	usage, err := h.RefreshUsage()
	if err != nil {
		t.Fatal(err)
	}
	if len(usage.Windows) != 1 {
		t.Fatalf("expected one window, got %+v", usage.Windows)
	}
	window := usage.Windows[0]
	if window.PercentUsed != 42 || window.ResetAtEpochSeconds != time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC).Unix() {
		t.Fatalf("unexpected window %+v", window)
	}
	// The polled read is cached: a second Usage does not spawn another probe.
	probes := filepath.Join(os.Getenv("VIBE_HOME"), "requests.jsonl")
	before, _ := os.ReadFile(probes)
	if _, err := h.Usage(); err != nil {
		t.Fatal(err)
	}
	after, _ := os.ReadFile(probes)
	if string(before) != string(after) {
		t.Error("the cached usage read spawned another probe")
	}
	if _, err := h.RefreshUsage(); err != nil {
		t.Fatal(err)
	}
	after, _ = os.ReadFile(probes)
	if string(before) == string(after) {
		t.Error("a refresh should probe again")
	}

	// No budget is a valid answer: unavailable, not a failure.
	t.Setenv("KIAO_TEST_VIBE_ACCOUNT", `{"status": "ready", "budget": null}`)
	usage, err = h.RefreshUsage()
	if err != nil || len(usage.Windows) != 0 {
		t.Fatalf("a null budget should read as empty without error: %+v %v", usage, err)
	}

	// A signed-out account is an error, so the panel keeps its previous figures.
	t.Setenv("KIAO_TEST_VIBE_ACCOUNT", `{"status": "missing_key", "budget": null}`)
	if _, err = h.RefreshUsage(); err == nil {
		t.Fatal("a missing key should surface as an error")
	}
	if err := h.TestCredential(t.Context()); !errors.Is(err, errAuth) {
		t.Fatal("the connection test must bypass the cached quota", err)
	}
	if err := h.cfg.Credentials.Put(runnerconfig.VibeCredential, credentials.Values{}); err != nil {
		t.Fatal(err)
	}
	if _, err := h.Usage(); !errors.Is(err, errAuth) {
		t.Fatal("clearing the credential must invalidate the cached quota", err)
	}
}

func TestBuiltinEfforts(t *testing.T) {
	h := appServerFixture(t)
	opts := h.Options()
	model, ok := api.FindHarnessOption(opts.Models, "mistral-large-4-0")
	if !ok || model.DefaultEffort != "high" || opts.DefaultEffort != "high" {
		t.Fatalf("unexpected Mistral Large 4 defaults %+v", opts)
	}
	for _, choices := range [][]api.HarnessOption{model.Efforts, opts.Efforts} {
		var efforts []string
		for _, effort := range choices {
			efforts = append(efforts, effort.Value)
		}
		if strings.Join(efforts, ",") != "low,medium,high" {
			t.Fatalf("Mistral Large 4 efforts = %v", efforts)
		}
	}
}

func TestVibeCatalogueFollowsTheSignedInAccount(t *testing.T) {
	h := appServerFixture(t)
	config := `
allowed_models = ["*"]
[models.mistral-large-4-0]
thinking_levels = ["medium", "high", "xhigh", "max"]
[models.other]
name = "other"
provider = "custom"
thinking_levels = ["high", "max"]
thinking = "max"
`
	if err := os.WriteFile(filepath.Join(runnerconfig.VibeSourceHome(), "config.toml"), []byte(config), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("KIAO_TEST_VIBE_MODEL_SETTINGS", `{"allowed_models":["*"],"models":{
		"mistral-large-4-0":{"thinking_levels":["medium","high","xhigh","max"]},
		"other":{"name":"other","provider":"custom","thinking_levels":["high","max"],"thinking":"max"}
	}}`)
	t.Setenv("KIAO_TEST_VIBE_CATALOGUE", `{
		"activeModel":{"alias":"mistral-5-0-flash"},
		"models":[
			{"alias":"mistral-5-0-flash","displayName":"Mistral 5 Flash","source":"catalog","thinking":"high","thinkingLevels":["low","high","max"]},
			{"alias":"locked","source":"catalog","requires":{"kind":"higher_plan"}},
			{"alias":"unconfigured","source":"local","missingApiKey":{"provider":"custom"}},
			{"alias":"mistral-large-4-0","name":"mistral-large-4-0","source":"local","thinking":"high","thinkingLevels":["medium","high","xhigh","max"]},
			{"alias":"other","source":"local","thinking":"max","thinkingLevels":["high","max"]}
		]
	}`)
	assertSignedOut := func() {
		t.Helper()
		if opts := h.Options(); len(opts.Models) != 1 || opts.DefaultModel != "mistral-large-4-0" {
			t.Fatalf("signed-out Vibe options = %+v", opts)
		}
	}
	assertSignedOut()
	if err := h.cfg.Credentials.Put(runnerconfig.VibeCredential, fixtureSession(t)); err != nil {
		t.Fatal(err)
	}

	opts := h.Options()
	models := opts.Models
	if len(models) != 3 || opts.DefaultModel != "mistral-5-0-flash" || opts.DefaultEffort != "high" {
		t.Fatalf("unexpected Vibe catalogue %+v", opts)
	}
	flash, ok := api.FindHarnessOption(models, "mistral-5-0-flash")
	if !ok || flash.Label != "Mistral 5 Flash" || len(flash.Efforts) != 3 || !api.HasHarnessOption(flash.Efforts, "max") {
		t.Errorf("unexpected catalogue model %+v", flash)
	}
	large, ok := api.FindHarnessOption(models, "mistral-large-4-0")
	if !ok || large.DefaultEffort != "high" || len(large.Efforts) != 2 ||
		!api.HasHarnessOption(large.Efforts, "medium") || !api.HasHarnessOption(large.Efforts, "high") {
		t.Errorf("unexpected Mistral Large 4 choices %+v", large)
	}
	other, ok := api.FindHarnessOption(models, "other")
	if !ok || other.DefaultEffort != "max" || !api.HasHarnessOption(other.Efforts, "max") {
		t.Errorf("custom model lost its own reasoning level %+v", other)
	}
	if err := h.cfg.Credentials.Put(runnerconfig.VibeCredential, credentials.Values{}); err != nil {
		t.Fatal(err)
	}
	assertSignedOut()
}

var _ api.HarnessDeviceLogin = (*Harness)(nil)
