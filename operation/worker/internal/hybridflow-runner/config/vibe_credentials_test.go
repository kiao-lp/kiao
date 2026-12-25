package config

import (
	"os"
	"path/filepath"
	"testing"

	"kiao/worker/internal/core/credentials"
)

func TestVibeBrowserSessionSurvivesRestartAndRespectsClear(t *testing.T) {
	c := credentialConfig(t)
	c.ClaudeDisabled, c.CodexDisabled, c.MuseDisabled = true, true, true
	source := t.TempDir()
	t.Setenv("KIAO_WORKER_NATIVE_CREDENTIALS", "")
	t.Setenv("KIAO_WORKER_CREDENTIALS_RUNTIME_PATH", "")
	t.Setenv("VIBE_HOME", source)
	t.Setenv("MISTRAL_API_KEY", "shell-key")
	credentialFixtureFile(t, filepath.Join(source, ".env"), "MISTRAL_API_KEY=file-key")
	credentialFixtureFile(t, filepath.Join(source, "auth_mechanism.json"), `{"mechanism":"api_key"}`)
	if err := c.Credentials.Put(VibeCredential, credentials.Values{Secret: "legacy-key"}); err != nil {
		t.Fatal(err)
	}

	withWorker := func(check func(path string)) {
		t.Helper()
		n, err := c.StartNativeCredentials()
		if err != nil {
			t.Fatal(err)
		}
		defer n.Close()
		home, err := n.VibeHome()
		if err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(filepath.Join(home, ".env")); !os.IsNotExist(err) {
			t.Fatal("worker inherited the shell's provider keys")
		}
		check(filepath.Join(home, VibeTokensFile))
	}

	withWorker(func(path string) {
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatal("legacy key became a session")
		}
		credentialFixtureFile(t, path, `{"api_key":"not-a-session"}`)
		if err := c.Native.Capture("vibe"); err == nil {
			t.Fatal("a non-OIDC file was accepted")
		}
		if err := os.Remove(path); err != nil {
			t.Fatal(err)
		}
	})
	session := `{"version":1,"entries":{"cli-oidc:v1:tokens":"{\"access_token\":\"access\",\"id_token\":\"id\",\"refresh_token\":\"refresh\"}"}}`
	original := filepath.Join(source, VibeTokensFile)
	credentialFixtureFile(t, original, session)
	withWorker(func(path string) {
		if c.Credentials.Values(VibeCredential).Secret != session {
			t.Fatal("existing browser session did not supersede the legacy key")
		}
		if info, err := os.Lstat(path); err != nil || !info.Mode().IsRegular() || info.Mode().Perm() != 0600 {
			t.Fatal("expected a private regular file", err)
		}
	})
	// A different browser session in the shell cannot replace the saved one.
	credentialFixtureFile(t, original, `{"version":1,"entries":{"cli-oidc:v1:tokens":"{\"access_token\":\"other\",\"id_token\":\"other\"}"}}`)
	withWorker(func(path string) {
		if data, err := os.ReadFile(path); err != nil || string(data) != session {
			t.Fatal("worker did not restore its saved session", err)
		}
		catalog := credentials.Catalog{Store: c.Credentials, Apply: map[string]func(credentials.Values) error{
			VibeCredential: func(v credentials.Values) error { return c.Native.Apply(VibeCredential, v) },
		}}
		if err := catalog.Clear(credentials.Requirement{ID: VibeCredential}); err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatal("clear left the browser session on disk")
		}
	})
	withWorker(func(path string) {
		if _, err := os.Stat(path); !os.IsNotExist(err) || c.Credentials.Values(VibeCredential).Secret != "" {
			t.Fatal("restart restored the cleared session")
		}
		if _, err := os.Stat(original); err != nil {
			t.Fatal("the owner's CLI session should remain available", err)
		}
	})
}
