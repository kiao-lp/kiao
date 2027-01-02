package runnerhttp

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	coreconfig "kiao/worker/internal/core/config"
	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/core/httpbroker"
	"kiao/worker/internal/hybridflow-runner/boards"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	"kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/harnesses/pi"
	"kiao/worker/internal/hybridflow-runner/harnesses/vibe"
)

type credentialListing struct {
	Entries, Templates, Available  []credentials.Entry
	DiscoveryWarnings              []string
	ConnectionError, ManifestError string
}

func (listing credentialListing) entry(t *testing.T, id string, want credentials.Demand) credentials.Entry {
	t.Helper()
	var result credentials.Entry
	for _, entry := range listing.Entries {
		if entry.ID == id {
			if result.ID != "" {
				t.Fatalf("duplicate %s", id)
			}
			result = entry
		}
	}
	if result.Demand != want || (want == "") != (result.ID == "") {
		t.Fatalf("%s demand %q, want %q (empty means absent)", id, result.Demand, want)
	}
	if want != credentials.Declared && len(result.Requesters) > 0 {
		t.Fatalf("%s has stale requesters: %+v", id, result.Requesters)
	}
	if want == credentials.Unknown && len(result.UnavailableSources) == 0 {
		t.Fatalf("%s lacks source information", id)
	}
	return result
}

func inventoryFixture(t *testing.T) (*Service, *credentials.Catalog, func(bool) credentialListing) {
	t.Helper()
	root, state := t.TempDir(), t.TempDir()
	store, err := credentials.Open(root, filepath.Join(t.TempDir(), "vault"), "")
	if err != nil {
		t.Fatal(err)
	}
	cfg := &runnerconfig.Config{Credentials: store, Config: &coreconfig.Config{DCMSRoot: root, StatePath: state},
		Containers: &containerexec.Executor{StatePath: state, Transports: map[string]containerexec.Transport{
			containerexec.ResponsesTransport: containerexec.Responses{},
			containerexec.GitSSHTransport:    containerexec.GitSSH{}, containerexec.GHCRPushTransport: containerexec.GHCRPush{},
		}}}
	s := &Service{cfg: cfg, hybridflowStore: boards.ConfiguredStore(cfg),
		harnesses: &harnesses.HarnessRegistry{Profiles: pi.NewPiProfiles(cfg), Entries: []harnesses.HarnessEntry{
			{Name: "codex", Label: "Codex", Allowed: true}, {Name: "pi", Allowed: true},
			{Name: "vibe", Label: "Mistral Vibe", Allowed: true},
		}}}
	catalog := s.CredentialCatalog()
	mux := http.NewServeMux()
	for _, route := range catalog.Routes() {
		mux.HandleFunc(route.Pattern, route.Handler)
	}
	return s, catalog, func(local bool) credentialListing {
		t.Helper()
		url := "/credentials"
		if local {
			url += "?local=true"
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", url, nil))
		var listing credentialListing
		if w.Code != 200 || strings.Contains(w.Body.String(), "private-fixture") || json.Unmarshal(w.Body.Bytes(), &listing) != nil {
			t.Fatalf("expected masked catalogue, HTTP %d", w.Code)
		}
		return listing
	}
}

func writeCredentialSource(t *testing.T, path, data string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestVibeConnectionTestFollowsOnlyItsOwnSession(t *testing.T) {
	svc, _, _ := inventoryFixture(t)
	bin, err := filepath.Abs("../harnesses/vibe/testdata")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
	t.Setenv("VIBE_HOME", t.TempDir())
	t.Setenv("KIAO_WORKER_NATIVE_CREDENTIALS", "")
	t.Setenv("KIAO_WORKER_CREDENTIALS_RUNTIME_PATH", "")
	svc.cfg.ClaudeDisabled, svc.cfg.CodexDisabled = true, true
	native, err := svc.cfg.StartNativeCredentials()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(native.Close)
	svc.harnesses.Set("vibe", vibe.New(svc.cfg))
	catalog := svc.CredentialCatalog()
	req, err := catalog.Find(runnerconfig.VibeCredential)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(bin, runnerconfig.VibeTokensFile))
	if err != nil {
		t.Fatal(err)
	}
	expired := strings.Replace(string(raw), "4102444800", "1", 1)
	if err := catalog.Store.Put(req.ID, credentials.Values{Secret: expired}); err != nil {
		t.Fatal(err)
	}
	if err := catalog.Check(t.Context(), req); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(catalog.Store.Values(req.ID).Secret, "fresh-refresh") {
		t.Fatal("connection test lost the renewed session")
	}
	catalog.Procedures[req.Test] = credentials.Procedure{Run: func(_ context.Context, id string, v credentials.Values) error {
		v.Secret = strings.Replace(v.Secret, "fixture-session", "new-login", 1)
		return catalog.Store.Put(id, v)
	}}
	if err := catalog.Check(t.Context(), req); err == nil {
		t.Fatal("a concurrent sign-in must not inherit the first session's test result")
	}
}

func TestCredentialInventoryManagedAccess(t *testing.T) {
	_, c, list := inventoryFixture(t)
	initial := list(false)
	for _, id := range []string{credentials.Confluence, credentials.Bitbucket, containerexec.ResponsesCredential, "GIT_SSH.default"} {
		initial.entry(t, id, "")
	}
	for _, id := range []string{credentials.ResourceManager, credentials.Hybridflow} {
		entry := initial.entry(t, id, credentials.Declared)
		if len(entry.Requesters) != 1 || entry.Requesters[0].Kind != "service" || entry.Description == "" {
			t.Fatalf("%s has no service or purpose", id)
		}
	}
	host := initial.entry(t, "CODEX_TOKEN", credentials.Declared)
	if len(host.Requesters) != 1 || host.Requesters[0].Kind != "harness" || host.Requesters[0].Name != "Codex" {
		t.Fatal("missing host sign-in requester")
	}
	vibe := initial.entry(t, "VIBE_TOKEN", credentials.Declared)
	if len(vibe.Fields) != 0 || !slices.Equal(vibe.Requesters, []credentials.Requester{{Kind: "harness", ID: "vibe", Name: "Mistral Vibe"}}) {
		t.Fatal("browser sign-in should identify its harness without soliciting a key")
	}
	if len(initial.Available) != 1 || initial.Available[0].ID != containerexec.ResponsesCredential {
		t.Fatal("expected the Container Codex setup choice")
	}
	if _, err := c.Find(credentials.Confluence); !os.IsNotExist(err) {
		t.Fatal("offered a new native Confluence credential")
	}
	specs := []httpbroker.ConnectionSpec{
		{Integration: "bitbucket", Type: "bitbucket-cloud", Scheme: "bitbucketBearer", Mode: "bearer"},
		{Integration: "confluence", Type: "atlassian-confluence", Scheme: "confluenceBasic", Mode: "basic"},
	}
	specs[0] = specs[0].ForAgent("review", "Reviewer")
	var offline bool
	manager := c.Connections.(*httpbroker.Connections)
	manager.Discover = func(context.Context) ([]httpbroker.ConnectionSpec, error) {
		if offline {
			return nil, fmt.Errorf("private-fixture")
		}
		return specs, nil
	}
	managed := list(false)
	managed.entry(t, credentials.Confluence, "")
	managed.entry(t, credentials.Bitbucket, "")
	var setup string
	for _, entry := range managed.Entries {
		if entry.Connection != nil {
			managed.entry(t, entry.ID, credentials.Declared)
			if entry.Connection.Type == "bitbucket-cloud" {
				setup = entry.ID
			}
		}
	}
	if setup == "" || len(managed.Entries) != len(initial.Entries)+2 {
		t.Fatal("missing managed requests")
	}
	saved, err := manager.Change(t.Context(), setup+"team", &credentials.Patch{URL: new("https://api.bitbucket.org"), Secret: new("private-fixture-managed")})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Store.Put(credentials.Bitbucket, credentials.Values{Secret: "private-fixture-native"}); err != nil {
		t.Fatal(err)
	}
	active := list(false)
	active.entry(t, credentials.Bitbucket, "")
	connection := active.entry(t, saved.ID, credentials.Declared)
	if !connection.HasSecret || !slices.Equal(connection.Requesters,
		[]credentials.Requester{{Kind: "agent", ID: "review", Name: "Reviewer", Integration: "Bitbucket"}}) {
		t.Fatalf("missing managed access: %+v", connection)
	}
	offline = true
	stale := list(false)
	stale.entry(t, saved.ID, credentials.Unknown)
	if stale.ConnectionError == "" {
		t.Fatal("missing connection discovery warning")
	}
	if _, err := manager.Change(t.Context(), setup+"other", &credentials.Patch{URL: new("https://api.bitbucket.org"), Secret: new("private-fixture")}); err == nil {
		t.Fatal("created a connection from stale discovery")
	}
	offline, specs = false, nil
	if !list(false).entry(t, saved.ID, credentials.Undeclared).HasSecret {
		t.Fatal("removing the request removed the saved managed connection")
	}
}

func TestCredentialInventoryProfilesAndProject(t *testing.T) {
	svc, c, list := inventoryFixture(t)
	channels := filepath.Join(svc.cfg.StatePath, containerexec.ProfileFile)
	profiles := filepath.Join(svc.cfg.StatePath, "harness-profiles.json")
	manifest := filepath.Join(svc.cfg.DCMSRoot, credentials.ProjectManifestFile)
	writeCredentialSource(t, channels, `{"version":1,"profiles":[{"id":"one","image":"sha256:`+strings.Repeat("a", 64)+`","channels":[
        {"transport":"git-ssh","destination":"ssh://git@example.com","resource":"/org/repo","operation":"read","credential":"GIT_SSH.repo"},
        {"transport":"git-ssh","destination":"ssh://git@example.com","resource":"/org/repo","operation":"write","credential":"GIT_SSH.repo"},
        {"transport":"ghcr-push","destination":"https://ghcr.io","resource":"/org/image:latest","operation":"PUSH","credential":"GHCR_PUBLISH.build"},
        {"transport":"git-ssh","destination":"ssh://git@example.com","resource":"/org/wrong","operation":"read","credential":"ATLASSIAN_BITBUCKET"},
        {"transport":"codex-responses","destination":"https://api.openai.com","resource":"/v1/responses","operation":"POST","credential":"CODEX_RESPONSES_KEY"}
    ]}]}`)
	writeCredentialSource(t, profiles, `{"version":1,"profiles":[{"id":"z","name":"Writer","connections":[{"secretRef":"private:chat","models":[{"id":"private-fixture"}]},{"secretRef":"private:chat"},{"secretRef":"env:CHAT_KEY"},{}]},
		{"id":"a","name":"Editor","connections":[{"secretRef":"private:chat","baseUrl":"https://private-fixture.example.com"}]}]}`)
	writeCredentialSource(t, manifest, `{"version":1,"projectId":"e7863d42-53b4-4fef-a3d5-f6f3a9ad13ea","credentials":[{"name":"SITE","scope":"local","description":"Read the build report."},{"name":"OTHER","scope":"shared"}]}`)
	active := list(false)
	active.entry(t, credentials.Bitbucket, "")
	if key := active.entry(t, "GIT_SSH.repo", credentials.Declared); key.AllowGitPush == nil || *key.AllowGitPush {
		t.Fatal("push granted by profile")
	}
	if project := active.entry(t, "PROJECT.SITE", credentials.Declared); project.AllowSystemScripts == nil || *project.AllowSystemScripts {
		t.Fatal("script access granted by manifest")
	}
	project := active.entry(t, "PROJECT.SITE", credentials.Declared)
	if !slices.Equal(project.Requesters, []credentials.Requester{{Kind: "project", Name: filepath.Base(svc.cfg.DCMSRoot)}}) ||
		project.Description != "Read the build report." || active.entry(t, "PROJECT.OTHER", credentials.Declared).Description != "" {
		t.Fatal("project name or optional manifest description lost")
	}
	git := active.entry(t, "GIT_SSH.repo", credentials.Declared).Requesters
	if len(git) != 2 || git[0].Name != "one" || git[1].Name != "one" ||
		!strings.Contains(git[0].Purpose, "Fetch") || !strings.Contains(git[1].Purpose, "Push") {
		t.Fatalf("missing declared Git operations: %+v", git)
	}
	for _, id := range []string{"GHCR_PUBLISH.build", containerexec.ResponsesCredential} {
		if !slices.Equal(active.entry(t, id, credentials.Declared).Requesters, []credentials.Requester{{Kind: "execution-profile", Name: "one"}}) {
			t.Fatalf("missing execution profile on %s", id)
		}
	}
	chat := active.entry(t, "PI_KEY.chat", credentials.Declared)
	if !slices.Equal(chat.Requesters, []credentials.Requester{{Kind: "pi-profile", ID: "a", Name: "Editor"}, {Kind: "pi-profile", ID: "z", Name: "Writer"}}) {
		t.Fatalf("wrong profiles sharing a Pi key: %+v", chat.Requesters)
	}
	if chat.Test != "pi-connection" {
		t.Fatal("lost test on shared Pi key")
	}
	ids := []string{"GIT_SSH.repo", "GHCR_PUBLISH.build", "PI_KEY.chat", "PI_ENV.CHAT_KEY", containerexec.ResponsesCredential}
	for _, id := range ids {
		if active.entry(t, id, credentials.Declared).HasSecret {
			t.Fatal("profile supplied a credential")
		}
		if id != "GIT_SSH.repo" {
			if err := c.Store.Put(id, credentials.Values{Secret: "private-fixture"}); err != nil {
				t.Fatal(err)
			}
		}
	}
	for _, path := range []string{channels, profiles, manifest} {
		writeCredentialSource(t, path, "private-fixture")
	}
	failed := list(false)
	for _, id := range ids {
		failed.entry(t, id, credentials.Unknown)
	}
	if len(failed.DiscoveryWarnings) != 2 || failed.ManifestError == "" {
		t.Fatal("missing profile or manifest error")
	}
	if _, err := c.Find("PROJECT.SITE"); err == nil {
		t.Fatal("accepted an invalid project declaration")
	}
	for _, path := range []string{channels, profiles, manifest} {
		if err := os.Remove(path); err != nil {
			t.Fatal(err)
		}
	}
	removed := list(false)
	removed.entry(t, "PROJECT.SITE", "")
	removed.entry(t, "GIT_SSH.repo", "")
	for _, id := range ids[1:] {
		if entry := removed.entry(t, id, credentials.Undeclared); !entry.HasSecret || entry.Test != "" {
			t.Fatalf("invalid saved %s", id)
		}
		if _, err := c.Find(id); err != nil {
			t.Fatal(err)
		}
	}
	svc.harnesses.Entries[0].Allowed, svc.harnesses.Entries[1].Allowed = false, false
	disabled := list(false)
	disabled.entry(t, "CODEX_TOKEN", "")
	disabled.entry(t, "PI_KEY.chat", "")
	for _, key := range disabled.Templates {
		if key.ID == credentials.PiPrefix {
			t.Fatal("Pi setup bypassed harness switch")
		}
	}
}

func TestCredentialInventoryImportsAndHostGit(t *testing.T) {
	svc, c, list := inventoryFixture(t)
	ssh := t.TempDir()
	t.Setenv("KIAO_WORKER_GIT_SSH_DIRECTORY", ssh)
	writeCredentialSource(t, filepath.Join(ssh, "id_ed25519"), "-----BEGIN OPENSSH PRIVATE KEY-----\nprivate-fixture\n")
	writeCredentialSource(t, filepath.Join(svc.cfg.StatePath, "atlassian.json"), `{"confluence":{"email":"reader@example.com","url":"https://example.com","token":"private-fixture"}}`)
	if err := svc.cfg.MigrateCredentials(); err != nil {
		t.Fatal(err)
	}
	const key = "GIT_SSH.id_ed25519"
	before := list(false)
	before.entry(t, key, credentials.Undeclared)
	legacy := before.entry(t, credentials.Confluence, credentials.Undeclared)
	if !legacy.HasSecret || legacy.Test == "" || legacy.User != "reader@example.com" {
		t.Fatal("lost migrated connection")
	}
	req, err := c.Find(legacy.ID)
	if err != nil || c.Update(req, credentials.Patch{User: new("owner@example.com")}) != nil || c.Store.Values(legacy.ID).Secret != "private-fixture" {
		t.Fatal("editing migrated account lost token")
	}
	if err := c.Clear(req); err != nil {
		t.Fatal(err)
	}
	list(false).entry(t, legacy.ID, "")
	git := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = svc.cfg.DCMSRoot
		if err := cmd.Run(); err != nil {
			t.Fatal(err)
		}
	}
	git("init", "-q")
	git("remote", "add", "origin", "https://example.com/team/repo.git")
	list(false).entry(t, key, credentials.Undeclared)
	git("remote", "set-url", "origin", "git@example.com:private-fixture/repo.git")
	for id, v := range map[string]credentials.Values{
		"GIT_SSH.different": {URL: "ssh://git@different.example.com/team/repo.git", Secret: "private-fixture"},
		"GIT_SSH.pinned":    {URL: "ssh://git@example.com/team/repo.git", HostKey: "pin", Secret: "private-fixture"},
	} {
		if err := c.Store.Put(id, v); err != nil {
			t.Fatal(err)
		}
	}
	remote := list(false)
	if entry := remote.entry(t, key, credentials.Declared); len(entry.Requesters) != 1 ||
		entry.Requesters[0].Kind != "git" || !strings.Contains(entry.Requesters[0].Purpose, "may try") {
		t.Fatal("host Git should describe a candidate key")
	}
	remote.entry(t, "GIT_SSH.different", credentials.Undeclared)
	remote.entry(t, "GIT_SSH.pinned", credentials.Undeclared)
	git("remote", "remove", "origin")
	list(false).entry(t, key, credentials.Undeclared)
	writeCredentialSource(t, filepath.Join(svc.cfg.DCMSRoot, ".git", "config"), "[broken")
	unavailable := list(false)
	unavailable.entry(t, key, credentials.Unknown)
	unavailable.entry(t, "GIT_SSH.pinned", credentials.Undeclared)
	if len(unavailable.DiscoveryWarnings) != 1 {
		t.Fatal("expected a Git warning")
	}
}

func TestCredentialInventoryOnlyRecognizesOwnedBindings(t *testing.T) {
	svc, c, list := inventoryFixture(t)
	const key = "GIT_SSH.default"
	svc.cfg.Containers.Transports["other"] = containerexec.GitSSH{}
	writeCredentialSource(t, filepath.Join(svc.cfg.StatePath, containerexec.ProfileFile),
		`{"version":1,"profiles":[{"id":"one","image":"sha256:`+strings.Repeat("a", 64)+`","channels":[
		{"transport":"other","destination":"ssh://git@example.com","resource":"/org/repo","operation":"read","credential":"GIT_SSH.default"},
		{"transport":"ghcr-push","destination":"https://ghcr.io","resource":"/org/image:latest","operation":"PUSH","credential":"GIT_SSH.default"}
	]}]}`)
	writeCredentialSource(t, filepath.Join(svc.cfg.StatePath, "harness-profiles.json"),
		`{"version":1,"profiles":[{"connections":[{"secretRef":"env:bad-name"}]}]}`)
	initial := list(false)
	initial.entry(t, key, "")
	initial.entry(t, "PI_ENV.bad-name", "")

	// The owner may still choose the literal name "default" on a host-only worker.
	svc.cfg.Containers = nil
	req, err := c.Find(key)
	if err != nil || req.ID != key {
		t.Fatal("could not prepare a named key")
	}
	if err := c.Store.Put(key, credentials.Values{Secret: "private-fixture"}); err != nil {
		t.Fatal(err)
	}
	list(false).entry(t, key, credentials.Undeclared)
	if err := c.Clear(req); err != nil {
		t.Fatal(err)
	}
	list(false).entry(t, key, "")
}
