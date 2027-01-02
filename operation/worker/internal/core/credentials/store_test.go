package credentials

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"kiao/credentialstore"
	"kiao/worker/internal/core/access"
	coreconfig "kiao/worker/internal/core/config"
	"kiao/worker/internal/core/filesystem"
)

func fixture(t *testing.T) (*Store, *Catalog, Requirement) {
	t.Helper()
	s, err := Open(t.TempDir(), filepath.Join(t.TempDir(), "vault"), "")
	if err != nil {
		t.Fatal(err)
	}
	req := Requirement{ID: "EXAMPLE", Name: "Example service", Fields: []Field{{Name: "url"}, {Name: "user", Optional: true}, Token("Access token")}, Test: "read-example"}
	c := &Catalog{Store: s, Providers: []func() []Requirement{func() []Requirement { return []Requirement{req} }}, Procedures: map[string]Procedure{"read-example": {ID: "read-example", Kind: "test", Run: func(context.Context, string, Values) error { return nil }}}}
	req, err = c.Find(req.ID)
	if err != nil {
		t.Fatal(err)
	}
	return s, c, req
}

func credentialEntry(t *testing.T, c *Catalog, req Requirement) Entry {
	t.Helper()
	s, err := c.Store.Snapshot()
	if err != nil {
		t.Fatal(err)
	}
	return s.entry(req)
}

func TestObsoleteSecretDoesNotCountAsConfiguredOrTested(t *testing.T) {
	s, c, req := fixture(t)
	if err := s.Put(req.ID, Values{URL: "https://example.test", Secret: "old-key"}); err != nil {
		t.Fatal(err)
	}
	if err := c.Check(t.Context(), req); err != nil {
		t.Fatal(err)
	}
	req.SecretPresent = func(secret string) bool { return secret == "new-session" }
	if e := credentialEntry(t, c, req); e.HasSecret || e.Tested {
		t.Fatal("obsolete credential still looks usable")
	}
	if s.Values(req.ID).Secret != "old-key" {
		t.Fatal("reading the catalogue changed the saved credential")
	}
}

func TestCredentialLifecycle(t *testing.T) {
	s, c, req := fixture(t)
	ctx := context.Background()
	v := Values{User: "example-owner", URL: "https://api.example.test/base", Secret: "test-credential-value"}
	if req.Fields[1].Label != "User name" {
		t.Fatal(req.Fields)
	}
	if err := s.Import(req.ID, v, true); err != nil {
		t.Fatal(err)
	}
	if err := c.Check(ctx, req); err != nil {
		t.Fatal(err)
	}
	changedURL := "https://api2.example.test"
	invalid := "line\nbreak"
	if err := c.Update(req, Patch{Secret: &invalid}); err == nil || !credentialEntry(t, c, req).Tested {
		t.Fatal("a rejected edit must preserve the last successful test")
	}
	if err := c.Update(req, Patch{URL: &changedURL}); err != nil {
		t.Fatal(err)
	}
	if entry := credentialEntry(t, c, req); entry.Tested || !entry.HasSecret || entry.URL != changedURL || s.Values(req.ID).Secret != v.Secret {
		t.Fatal("partial edit didn't retain the secret and invalidate the test")
	}
	if err := s.Import(req.ID, v, true); err != nil || credentialEntry(t, c, req).URL != changedURL {
		t.Fatal("bootstrap overwrote manual edit")
	}
	if err := c.Check(ctx, req); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	for _, r := range c.Routes() {
		mux.HandleFunc(r.Pattern, r.Handler)
	}
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/credentials", nil))
	if w.Code != 200 || strings.Contains(w.Body.String(), v.Secret) || w.Header().Get("Cache-Control") != "no-store" || !strings.Contains(w.Body.String(), `"tested":true`) {
		t.Fatalf("invalid catalogue response, HTTP %d", w.Code)
	}
	data, err := os.ReadFile(s.path)
	if err != nil {
		t.Fatal(err)
	}
	for _, str := range []string{v.Secret, v.User, changedURL, req.ID} {
		if bytes.Contains(data, []byte(str)) {
			t.Fatal("credential file contained plaintext")
		}
	}
	info, err := os.Stat(s.path)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatal("credential file permissions", err)
	}
	loaded, err := credentialstore.Load(s.path)
	saved, _ := loaded.Get("", req.ID)
	if err != nil || saved.Secret != v.Secret || !saved.Tested {
		t.Fatal("independent reader did not see saved state", err)
	}
	second, err := loaded.Encode()
	if err != nil || bytes.Equal(data, second) {
		t.Fatal("each write needs a fresh nonce")
	}
	c.Procedures[req.Test] = Procedure{Run: func(context.Context, string, Values) error { return errors.New("rejected credential " + v.Secret) }}
	if err := c.Check(ctx, req); err == nil || strings.Contains(err.Error(), v.Secret) || credentialEntry(t, c, req).Tested {
		t.Fatal("failed probe leaked its cause or left a success flag")
	}
	if err := c.Clear(req); err != nil {
		t.Fatal(err)
	}
	if err := s.Import(req.ID, v, true); err != nil || credentialEntry(t, c, req).HasSecret {
		t.Fatal("a bootstrap credential resurrected a cleared entry")
	}
}

func TestConcurrentTestCannotCertifyReplacement(t *testing.T) {
	_, c, r := fixture(t)
	u, old, newValue := "https://example.test", "old", "new"
	if err := c.Update(r, Patch{URL: &u, Secret: &old}); err != nil {
		t.Fatal(err)
	}
	started, proceed := make(chan struct{}), make(chan struct{})
	c.Procedures[r.Test] = Procedure{Run: func(context.Context, string, Values) error { close(started); <-proceed; return nil }}
	result := make(chan error, 1)
	go func() { result <- c.Check(context.Background(), r) }()
	<-started
	if err := c.Update(r, Patch{Secret: &newValue}); err != nil {
		t.Fatal(err)
	}
	close(proceed)
	if err := <-result; err == nil || credentialEntry(t, c, r).Tested {
		t.Fatal("outdated probe certified a different credential")
	}
}

func TestPrivateStoreLocationAndAuthenticatedFile(t *testing.T) {
	root, dir := t.TempDir(), filepath.Join(t.TempDir(), "vault")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	nested := filepath.Join(root, "inside")
	if _, err := Open(root, nested, ""); err == nil {
		t.Fatal("created a vault in the document tree")
	}
	if _, err := Open(root, filepath.Dir(root), ""); err == nil {
		t.Fatal("accepted an ancestor of the document tree")
	}
	if err := os.Symlink(root, filepath.Join(dir, "alias")); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(root, filepath.Join(dir, "alias", "nested"), ""); err == nil {
		t.Fatal("followed a vault symlink into the document tree")
	}
	s, err := Open(root, dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Put("sample", Values{Secret: "fixture"}); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(dir, filepath.Join(root, "linked")); err != nil {
		t.Fatal(err)
	}
	storage := filesystem.NewStorage(root, "", dir)
	if _, err := storage.Resolve("linked/" + credentialstore.Filename); !errors.Is(err, filesystem.ErrStatePath) {
		t.Fatal("file API exposed vault through a link", err)
	}
	path := filepath.Join(dir, credentialstore.Filename)
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var envelope struct {
		Version int    `json:"version"`
		Key     string `json:"key"`
		Data    []byte `json:"data"`
	}
	if err := json.Unmarshal(data, &envelope); err != nil {
		t.Fatal(err)
	}
	envelope.Data[len(envelope.Data)-1] ^= 1
	damaged, _ := json.Marshal(envelope)
	if err := os.WriteFile(path, damaged, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(root, dir, ""); err == nil {
		t.Fatal("opened a modified vault")
	}
	unchanged, _ := os.ReadFile(path)
	if !bytes.Equal(unchanged, damaged) {
		t.Fatal("overwrote a damaged vault")
	}
}

func TestGitSelectedKeyUsesOnlyPrivateDescriptor(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("the distributed worker uses Linux memory file descriptors")
	}
	bin := t.TempDir()
	// Read the selected identity exactly as OpenSSH opens IdentityFile, after exec.
	fake := `#!/bin/sh
if [ "$1" = "-G" ]; then
    echo "hostname example.test"
    echo "identityfile /unused/host-key"
    exit 0
fi
count=0
while [ "$#" -gt 0 ]; do
    case "$1" in
      -i) shift
          case "$1" in /proc/*/fd/*) ;; *) exit 4 ;; esac
          [ "$(cat "$1")" = "fixture-private-value" ] || exit 5
          count=$((count+1));;
      */unused/host-key*) exit 6;;
    esac
    shift
done
[ "$count" -eq 1 ]
`
	if err := os.WriteFile(filepath.Join(bin, "ssh"), []byte(fake), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
	keys := []Values{{URL: "ssh://git@elsewhere.test/repo", Secret: "unrelated"}, {URL: "ssh://git@example.test/repo", Secret: "fixture-private-value"}}
	if err := gitSSH(context.Background(), keys, []string{"git@example.test", "git-upload-pack /repo"}, false); err != nil {
		t.Fatal(err)
	}
	if err := gitSSH(context.Background(), nil, []string{"git@example.test"}, true); err == nil {
		t.Fatal("tested without an identity")
	}
	store, _, _ := fixture(t)
	if err := store.Put(GitPrefix+"host", keys[1]); err != nil {
		t.Fatal(err)
	}
	if err := store.Put(GitPrefix+"profile", Values{URL: keys[1].URL, HostKey: "fixture host key", Secret: "delegated identity"}); err != nil {
		t.Fatal(err)
	}
	if code := RunGitSSH(store.path, store.location.Context, "", []string{"git@example.test", "git-upload-pack '/repo'"}); code != 0 {
		t.Fatalf("host Git did not select its conventional identity, exit %d", code)
	}
}

func TestTurnCallbackCannotManageCredentials(t *testing.T) {
	_, c, _ := fixture(t)
	mux := http.NewServeMux()
	for _, route := range c.Routes() {
		mux.HandleFunc(route.Pattern, route.Handler)
	}
	auth := access.NewAuthenticator(&coreconfig.Config{AuthMode: "prod"})
	tokens := access.NewTurnTokenRegistry()
	auth.AcceptTurnTokens(tokens)
	token, err := tokens.Issue(access.Identity{User: "owner"}, "conversation/turn")
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct{ method, path string }{
		{"GET", "/credentials"}, {"PUT", "/credentials/EXAMPLE"}, {"DELETE", "/credentials/EXAMPLE"}, {"POST", "/credentials/EXAMPLE/test"},
		{"GET", "/credentials?local=true"}, {"PUT", "/credentials/HTTP_BROKER.issues"}, {"DELETE", "/credentials/HTTP_BROKER.issues"},
	} {
		r := httptest.NewRequest(test.method, test.path, nil)
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		auth.Middleware(mux).ServeHTTP(w, r)
		if w.Code != http.StatusForbidden || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s returned %d", test.path, w.Code)
		}
	}
}
