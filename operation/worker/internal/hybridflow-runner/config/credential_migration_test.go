package config

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"

	coreconfig "kiao/worker/internal/core/config"
	"kiao/worker/internal/core/credentials"
)

func credentialConfig(t *testing.T) *Config {
	t.Helper()
	root := t.TempDir()
	state := filepath.Join(root, ".kiao-config")
	if err := os.Mkdir(state, 0700); err != nil {
		t.Fatal(err)
	}
	s, err := credentials.Open(root, filepath.Join(t.TempDir(), "vault"), "")
	if err != nil {
		t.Fatal(err)
	}
	return &Config{Config: &coreconfig.Config{DCMSRoot: root, StatePath: state}, Credentials: s}
}

func credentialFixtureFile(t *testing.T, path, data string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestCredentialMigrationCanRetryAndKeepsReferences(t *testing.T) {
	c := credentialConfig(t)
	ssh := t.TempDir()
	t.Setenv("KIAO_WORKER_GIT_SSH_DIRECTORY", ssh)
	t.Setenv("_FIXTURE_PI_KEY", "environment-fixture")
	key := "-----BEGIN OPENSSH PRIVATE KEY-----\nfixture\n-----END OPENSSH PRIVATE KEY-----\n"
	credentialFixtureFile(t, filepath.Join(ssh, "for-git"), key)
	credentialFixtureFile(t, filepath.Join(ssh, "known_hosts"), "public fixture")
	atlassian := filepath.Join(c.StatePath, AtlassianConfigFile)
	credentialFixtureFile(t, atlassian, `{"bitbucket":{"workspace":"wk","repository":"repo","email":"owner@example.test","token":"old-token"},"other":{"keep":true}}`)
	pi := filepath.Join(c.StatePath, "harness-secrets", "private-name")
	credentialFixtureFile(t, pi, "pi-fixture\n")
	profiles := filepath.Join(c.StatePath, "harness-profiles.json")
	credentialFixtureFile(t, profiles, "invalid")
	c.HybridflowURL, c.HybridflowToken = "http://127.0.0.1:1234", "first"
	if err := c.MigrateCredentials(); err == nil {
		t.Fatal("bad profiles should leave the migration pending")
	}
	credentialFixtureFile(t, profiles, `{"profiles":[{"connections":[{"secretRef":"env:_FIXTURE_PI_KEY"},{"secretRef":"private:private-name"}]}]}`)
	if err := c.MigrateCredentials(); err != nil {
		t.Fatal(err)
	}
	s := c.Credentials
	for id, want := range map[string]string{credentials.Bitbucket: "old-token", credentials.PiPrefix + "private-name": "pi-fixture", credentials.PiEnvPrefix + "_FIXTURE_PI_KEY": "environment-fixture", credentials.GitPrefix + "for-git": key, credentials.Hybridflow: "first"} {
		if s.Values(id).Secret != want {
			t.Fatalf("%s was not imported", id)
		}
	}
	b, err := os.ReadFile(atlassian)
	if err != nil || bytes.Contains(b, []byte("old-token")) || bytes.Contains(b, []byte("owner@example.test")) || !bytes.Contains(b, []byte("other")) {
		t.Fatal("Atlassian defaults not preserved or credentials not retired", err)
	}
	cfg, err := c.ReadAtlassian()
	if err != nil || cfg.Bitbucket.Repository != "repo" || cfg.Bitbucket.Email != "owner@example.test" {
		t.Fatal("the normal event reader lost its settings", err)
	}
	if _, err = os.Stat(pi); !os.IsNotExist(err) {
		t.Fatal("legacy private key was not retired", err)
	}
	c.HybridflowURL, c.HybridflowToken = "http://127.0.0.1:2345", "rotated-service"
	if err = c.MigrateCredentials(); err != nil || s.Values(credentials.Hybridflow).Secret != "rotated-service" {
		t.Fatal("generated service token did not rotate", err)
	}
	if err = s.Put(credentials.Hybridflow, credentials.Values{URL: "https://fixed.test", Secret: "manual"}); err != nil {
		t.Fatal(err)
	}
	if err = c.MigrateCredentials(); err != nil || s.Values(credentials.Hybridflow).Secret != "manual" {
		t.Fatal("restart overwrote a manual choice", err)
	}
}

func TestConflictingLegacySourceIsPreserved(t *testing.T) {
	c := credentialConfig(t)
	t.Setenv("KIAO_WORKER_GIT_SSH_DIRECTORY", t.TempDir())
	path := filepath.Join(c.StatePath, "harness-secrets", "existing")
	credentialFixtureFile(t, path, "legacy")
	id := credentials.PiPrefix + "existing"
	if err := c.Credentials.AdoptLegacy(id, credentials.Values{Secret: "newer"}, true); err != nil {
		t.Fatal(err)
	}
	if err := c.MigrateCredentials(); err == nil {
		t.Fatal("conflicting migration should require resolution")
	}
	if b, err := os.ReadFile(path); err != nil || string(b) != "legacy" || c.Credentials.Values(id).Secret != "newer" {
		t.Fatal("a migration conflict lost a credential")
	}
}

func TestGeneratedConnectionsStayInTheirLaunch(t *testing.T) {
	first := credentialConfig(t)
	otherRoot := t.TempDir()
	otherStore, err := credentials.Open(otherRoot, first.Credentials.Directory(), "")
	if err != nil {
		t.Fatal(err)
	}
	second := &Config{Config: &coreconfig.Config{DCMSRoot: otherRoot}, Credentials: otherStore}
	persisted := credentials.Values{URL: "https://boards.example.test", Secret: "persistent-fixture"}
	if err := first.Credentials.Import(credentials.Hybridflow, persisted, true); err != nil {
		t.Fatal(err)
	}
	for _, entry := range []struct {
		config     *Config
		url, token string
	}{
		{first, "http://127.0.0.1:30100", "first-launch-fixture"},
		{second, "http://127.0.0.1:30200", "second-launch-fixture"},
	} {
		entry.config.HybridflowURL, entry.config.HybridflowToken = entry.url, entry.token
		entry.config.HybridflowEphemeral = true
		if err := entry.config.ImportServiceCredentials(); err != nil {
			t.Fatal(err)
		}
	}
	for _, c := range []*Config{first, second} {
		if v := c.Connection(credentials.Hybridflow); v.URL != c.HybridflowURL || v.Secret != c.HybridflowToken {
			t.Fatal("a worker resolved another launch's connection")
		}
	}
	restarted, err := credentials.Open(first.DCMSRoot, first.Credentials.Directory(), "")
	if err != nil {
		t.Fatal(err)
	}
	if restarted.Values(credentials.Hybridflow) != persisted {
		t.Fatal("a generated credential replaced the saved connection")
	}
	cold, err := credentials.Open(otherRoot, first.Credentials.Directory(), "")
	if err != nil {
		t.Fatal(err)
	}
	if cold.Values(credentials.Hybridflow) != (credentials.Values{}) {
		t.Fatal("a generated connection survived its launch")
	}
	if err := restarted.Put(credentials.Hybridflow, persisted); err != nil {
		t.Fatal(err)
	}
	if first.Connection(credentials.Hybridflow) != persisted || second.Connection(credentials.Hybridflow).URL != second.HybridflowURL {
		t.Fatal("a saved manual connection must take precedence only for its instance")
	}
}

func isolateCodexHome(t *testing.T, c *Config, source string) {
	t.Helper()
	t.Setenv("HOME", t.TempDir())
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("CODEX_HOME", source)
	t.Setenv("KIAO_WORKER_NATIVE_CREDENTIALS", "")
	t.Setenv("KIAO_WORKER_CREDENTIALS_RUNTIME_PATH", "")
	t.Setenv("CODEX_API_KEY", "")
	c.MuseDisabled, c.ClaudeDisabled, c.VibeDisabled = true, true, true
}

func TestNativeSignInCaptureAndManualClear(t *testing.T) {
	c := credentialConfig(t)
	isolateCodexHome(t, c, filepath.Join(c.StatePath, "old-codex-home"))
	legacy := filepath.Join(os.Getenv("CODEX_HOME"), "auth.json")
	credentialFixtureFile(t, legacy, `{"auth_mode":"apikey","OPENAI_API_KEY":"old"}`)
	n, err := c.StartNativeCredentials()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(n.Close)
	if _, err := os.Stat(legacy); !os.IsNotExist(err) {
		t.Fatal("left a service-owned legacy session", err)
	}
	id := HarnessCredential("codex")
	if !bytes.Contains([]byte(c.Credentials.Values(id).Secret), []byte(`"old"`)) {
		t.Fatal("missing initial session")
	}
	path := filepath.Join(os.Getenv("CODEX_HOME"), "auth.json")
	fresh := `{"auth_mode":"apikey","OPENAI_API_KEY":"new-fixture"}`
	credentialFixtureFile(t, path, fresh)
	if err := n.Capture("codex"); err != nil || c.Credentials.Values(id).Secret != fresh {
		t.Fatal("login result was not captured", err)
	}
	catalog := credentials.Catalog{Store: c.Credentials, Apply: map[string]func(credentials.Values) error{id: func(v credentials.Values) error { return n.Apply(id, v) }}, Procedures: map[string]credentials.Procedure{"test": {Run: func(context.Context, string, credentials.Values) error { return nil }}}}
	req := credentials.Requirement{ID: id, Fields: []credentials.Field{credentials.Token("Token")}, Test: "test"}
	if err := catalog.Check(context.Background(), req); err != nil {
		t.Fatal(err)
	}
	if err := catalog.Clear(req); err != nil {
		t.Fatal(err)
	}
	snapshot, err := c.Credentials.Snapshot()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) || snapshot.Values(id).Secret != "" {
		t.Fatal("clear left a usable native session or success status", err)
	}
}

func TestNativePrivatePathsIncludeCustomClaudeCredentials(t *testing.T) {
	c := credentialConfig(t)
	isolateCodexHome(t, c, t.TempDir())
	c.CodexDisabled, c.ClaudeDisabled = true, false
	t.Setenv("CLAUDE_CONFIG_DIR", t.TempDir())
	t.Setenv("CLAUDE_CODE_OAUTH_TOKEN", "")
	c.ClaudeCredentialsPath = filepath.Join(c.DCMSRoot, "legacy-claude.json")
	source := c.ClaudeCredentialsPath
	credentialFixtureFile(t, source, `{"session":"fixture"}`)
	n, err := c.StartNativeCredentials()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(n.Close)
	if !slices.Contains(n.PrivatePaths(), source) {
		t.Fatal("the original Claude credential path is missing from the private paths")
	}
}

func TestNativeRecoveryAdoptsOnlyRotationOfCurrentSession(t *testing.T) {
	c := credentialConfig(t)
	isolateCodexHome(t, c, t.TempDir())
	n, err := c.StartNativeCredentials()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(n.Close)
	id := HarnessCredential("codex")
	// Simulate the previous tmpfs home after an interrupted process.
	file := filepath.Join(t.TempDir(), "auth.json")
	if err := n.mark(file, "", nil); err != nil {
		t.Fatal(err)
	}
	rotated := `{"auth_mode":"apikey","OPENAI_API_KEY":"rotated-fixture"}`
	credentialFixtureFile(t, file, rotated)
	if err := n.recoverSession(id, file); err != nil || c.Credentials.Values(id).Secret != rotated {
		t.Fatal("lost a rotation after an unclean stop", err)
	}
	if err := c.Credentials.Put(id, credentials.Values{Secret: "owner-edited"}); err != nil {
		t.Fatal(err)
	}
	if err := n.recoverSession(id, file); err != nil || c.Credentials.Values(id).Secret != "owner-edited" {
		t.Fatal("stale runtime overwrote owner edit", err)
	}
}

func TestStaleNativeRotationDoesNotReplaceAnotherWorkersEdit(t *testing.T) {
	c := credentialConfig(t)
	isolateCodexHome(t, c, t.TempDir())
	id := HarnessCredential("codex")
	initial := `{"auth_mode":"apikey","OPENAI_API_KEY":"initial-fixture"}`
	if err := c.Credentials.Put(id, credentials.Values{Secret: initial}); err != nil {
		t.Fatal(err)
	}
	n, err := c.StartNativeCredentials()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(n.Close)
	other, err := credentials.Open(t.TempDir(), c.Credentials.Directory(), "")
	if err != nil {
		t.Fatal(err)
	}
	newer := `{"auth_mode":"apikey","OPENAI_API_KEY":"newer-fixture"}`
	if err := other.Put(id, credentials.Values{Secret: newer}); err != nil {
		t.Fatal(err)
	}
	path := n.homes[id].auth
	credentialFixtureFile(t, path, `{"auth_mode":"apikey","OPENAI_API_KEY":"stale-rotation-fixture"}`)
	if err := n.capture(id, false); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != newer || other.Values(id).Secret != newer {
		t.Fatal("the native home kept a superseded session or rolled back a saved edit", err)
	}
}

func TestNativeRuntimeUpgrade(t *testing.T) {
	for _, interrupted := range []string{"removed", "rotated"} {
		t.Run(interrupted, func(t *testing.T) {
			c := credentialConfig(t)
			source := t.TempDir()
			isolateCodexHome(t, c, source)
			const id = "CODEX_TOKEN"
			want := `{"auth_mode":"apikey","OPENAI_API_KEY":"saved-fixture"}`
			if err := c.Credentials.Put(id, credentials.Values{Secret: want}); err != nil {
				t.Fatal(err)
			}
			old, err := c.StartNativeCredentials()
			if err != nil {
				t.Fatal(err)
			}
			old.stop()
			<-old.done // simulate an interrupted worker, leaving its published link
			t.Cleanup(func() { os.RemoveAll(old.root) })
			if interrupted == "removed" {
				if err := os.RemoveAll(old.root); err != nil {
					t.Fatal(err)
				}
			} else {
				want = `{"auth_mode":"apikey","OPENAI_API_KEY":"renewed-fixture"}`
				credentialFixtureFile(t, filepath.Join(os.Getenv("CODEX_HOME"), "auth.json"), want)
			}
			service, err := os.MkdirTemp("/dev/shm", "kiao-service-test-")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { os.RemoveAll(service) })
			t.Setenv("KIAO_WORKER_CREDENTIALS_RUNTIME_PATH", service)
			t.Setenv("CODEX_HOME", source)
			current, err := c.StartNativeCredentials()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(current.Close)
			target, err := os.Readlink(current.link)
			if err != nil || target != current.root || filepath.Dir(target) != service {
				t.Fatalf("runtime outside service directory: %q (%v)", target, err)
			}
			if _, err := os.Lstat(old.root); !os.IsNotExist(err) {
				t.Fatal("previous runtime remains", err)
			}
			data, err := os.ReadFile(filepath.Join(os.Getenv("CODEX_HOME"), "auth.json"))
			if err != nil || string(data) != want || c.Credentials.Values(id).Secret != want {
				t.Fatal("upgrade lost the stored session", err)
			}
		})
	}
}

func TestNativeRuntimeRestoresMissingHome(t *testing.T) {
	c := credentialConfig(t)
	source := t.TempDir()
	isolateCodexHome(t, c, source)
	const id = "CODEX_TOKEN"
	const session = `{"auth_mode":"apikey","OPENAI_API_KEY":"saved-fixture"}`
	credentialFixtureFile(t, filepath.Join(source, "config.toml"), "# owner configuration")
	if err := c.Credentials.Put(id, credentials.Values{Secret: session}); err != nil {
		t.Fatal(err)
	}
	n, err := c.StartNativeCredentials()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(n.Close)
	dir := os.Getenv("CODEX_HOME")
	if err := os.RemoveAll(n.root); err != nil {
		t.Fatal(err)
	}
	if err := n.capture(id, false); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "auth.json")
	if data, err := os.ReadFile(path); err != nil || string(data) != session {
		t.Fatal("the worker did not restore the saved credential", err)
	}
	if target, err := os.Readlink(filepath.Join(dir, "config.toml")); err != nil || target != filepath.Join(source, "config.toml") {
		t.Fatal("the worker did not restore the configuration link", err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := n.capture(id, false); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("a missing auth file in an existing home was recreated", err)
	}
}

func TestNativeRuntimeRejectsRedirectedSessionDirectory(t *testing.T) {
	c := credentialConfig(t)
	isolateCodexHome(t, c, t.TempDir())
	n, err := c.StartNativeCredentials()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(n.Close)
	if err := os.RemoveAll(n.root); err != nil {
		t.Fatal(err)
	}
	target := t.TempDir()
	if err := os.Symlink(target, n.root); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Remove(n.root) })
	if err := n.Apply("CODEX_TOKEN", credentials.Values{Secret: "private-fixture"}); err == nil {
		t.Fatal("accepted a redirected runtime")
	}
	if entries, err := os.ReadDir(target); err != nil || len(entries) != 0 {
		t.Fatal("wrote through the redirected runtime", err)
	}
}

func TestGitMigrationSkipsUnrelatedHostKeys(t *testing.T) {
	c := credentialConfig(t)
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("KIAO_WORKER_GIT_SSH_DIRECTORY", "")
	key := "-----BEGIN OPENSSH PRIVATE KEY-----\nfixture\n-----END OPENSSH PRIVATE KEY-----\n"
	for _, name := range []string{"id_ed25519", "personal-gitlab", "server-admin"} {
		credentialFixtureFile(t, filepath.Join(home, ".ssh", name), key)
	}
	if err := c.migrateGit(); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"id_ed25519", "personal-gitlab"} {
		if c.Credentials.Values(credentials.GitPrefix+id).Secret != key {
			t.Fatalf("missing %s", id)
		}
	}
	if c.Credentials.Values(credentials.GitPrefix+"server-admin").Secret != "" {
		t.Fatal("copied an unrelated host credential")
	}
}
