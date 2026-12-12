package credentials

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"kiao/credentialstore"
)

func writeManifest(t *testing.T, root, projectID string) {
	t.Helper()
	data := fmt.Sprintf(`{"version":1,"projectId":%q,"credentials":[
		{"name":"SHARED_TOKEN","scope":"shared","multiline":true},
		{"name":"LOCAL_TOKEN","scope":"local"}
	]}`, projectID)
	if err := os.WriteFile(filepath.Join(root, ProjectManifestFile), []byte(data), 0644); err != nil {
		t.Fatal(err)
	}
}

func TestOnlyOwnerDesignatedProjectValuesCanBeReleased(t *testing.T) {
	root := t.TempDir()
	s := openVault(t, root, filepath.Join(t.TempDir(), "account"), "")
	c := &Catalog{Store: s}
	const id = ProjectPrefix + "SHARED_TOKEN"
	const value = "dedicated-script-fixture"
	// This is the record an older worker saved, before any script usage existed.
	if err := s.Put(id, Values{Secret: value}); err != nil {
		t.Fatal(err)
	}
	writeManifest(t, root, "e7863d42-53b4-4fef-a3d5-f6f3a9ad13ea")
	req := manifestRequirement(t, c, "SHARED_TOKEN")
	assertDenied := func() {
		t.Helper()
		got, err := s.ScriptSecrets().Resolve(id, "secret")
		if err == nil || got != "" || strings.Contains(err.Error(), value) {
			t.Fatal("the script reader must deny access without revealing a value")
		}
	}
	assertDenied()
	if err := c.Update(req, Patch{AllowSystemScripts: new(true)}); err == nil {
		t.Fatal("authorized an unspecified existing value")
	}
	if err := c.Update(req, Patch{Secret: new(value), AllowSystemScripts: new(true)}); err != nil {
		t.Fatal(err)
	}
	if projectValue(t, s, "SHARED_TOKEN") != value {
		t.Fatal("the owner-authorized value was not supplied")
	}
	if err := c.Update(req, Patch{AllowSystemScripts: new(false)}); err != nil {
		t.Fatal(err)
	}
	assertDenied()
	if s.Values(id).Secret != value {
		t.Fatal("revoking script access changed the saved value")
	}
	if err := s.withVault(func(v credentialstore.Vault) error {
		v.Put("", id, record{Values: Values{Secret: value}, Usage: "future-internal-usage"})
		return s.save(v)
	}); err != nil {
		t.Fatal(err)
	}
	assertDenied()
	if err := c.Update(req, Patch{Secret: new(value), AllowSystemScripts: new(true)}); err == nil {
		t.Fatal("a project declaration reclassified a credential with a different usage")
	}
	if err := c.Update(GitKey("example"), Patch{AllowSystemScripts: new(true), Secret: new("-----BEGIN OPENSSH PRIVATE KEY-----\nfixture")}); err == nil {
		t.Fatal("a Git credential accepted script access")
	}
}

func TestProjectPrivateKeyCannotBeDesignatedAsAScriptSecret(t *testing.T) {
	root := t.TempDir()
	s := openVault(t, root, filepath.Join(t.TempDir(), "account"), "")
	writeManifest(t, root, "e7863d42-53b4-4fef-a3d5-f6f3a9ad13ea")
	c := &Catalog{Store: s}
	req := manifestRequirement(t, c, "SHARED_TOKEN")
	for _, header := range []string{"-----BEGIN OPENSSH PRIVATE KEY-----", "-----BEGIN RSA PRIVATE KEY-----", "-----BEGIN PRIVATE KEY-----", "PuTTY-User-Key-File-3:"} {
		key := header + "\nprivate-key-body-fixture"
		if err := s.Put(req.ID, Values{Secret: key}); err != nil {
			t.Fatal(err)
		}
		got, err := s.ScriptSecrets().Resolve(req.ID, "secret")
		if got != "" || err == nil || !strings.Contains(err.Error(), "worker-managed SSH") || strings.Contains(err.Error(), "private-key-body-fixture") {
			t.Fatal("expected a safe SSH migration diagnostic for an existing project key")
		}
		err = c.Update(req, Patch{Secret: &key, AllowSystemScripts: new(true)})
		if err == nil || !strings.Contains(err.Error(), "worker-managed SSH") || strings.Contains(err.Error(), "private-key-body-fixture") {
			t.Fatal("expected refusal to designate a private key under a project name")
		}
	}
	const allowed = "multiline\nscript fixture"
	if err := c.Update(req, Patch{Secret: new(allowed), AllowSystemScripts: new(true)}); err != nil {
		t.Fatal(err)
	}
	err := c.Update(req, Patch{Secret: new("-----BEGIN OPENSSH PRIVATE KEY-----\nfixture")})
	if err == nil || projectValue(t, s, "SHARED_TOKEN") != allowed {
		t.Fatal("a private key replaced an authorized script secret on rotation")
	}
}

func manifestRequirement(t *testing.T, c *Catalog, name string) Requirement {
	t.Helper()
	r, err := c.Find(ProjectPrefix + name)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func projectValue(t *testing.T, s *Store, name string) string {
	t.Helper()
	value, err := s.ScriptSecrets().Resolve(ProjectPrefix+name, "secret")
	if err != nil {
		t.Fatal(err)
	}
	return value
}

func TestProjectScopesAcrossWorkersAndAfterMove(t *testing.T) {
	rootA, rootB := t.TempDir(), t.TempDir()
	account := filepath.Join(t.TempDir(), "account")
	writeManifest(t, rootA, "e7863d42-53b4-4fef-a3d5-f6f3a9ad13ea")
	writeManifest(t, rootB, "7ed990d9-a450-4f8b-9d86-9bd5f17559d9")
	a := &Catalog{Store: openVault(t, rootA, account, "")}
	b := &Catalog{Store: openVault(t, rootB, account, "")}
	sharedA := manifestRequirement(t, a, "SHARED_TOKEN")
	sharedB := manifestRequirement(t, b, "SHARED_TOKEN")
	localA := manifestRequirement(t, a, "LOCAL_TOKEN")
	localB := manifestRequirement(t, b, "LOCAL_TOKEN")
	initial, updated := "shared-initial-fixture", "shared-updated-fixture"
	if err := a.Update(sharedA, Patch{Secret: &initial, AllowSystemScripts: new(true)}); err != nil {
		t.Fatal(err)
	}
	if projectValue(t, b.Store, "SHARED_TOKEN") != initial {
		t.Fatal("another already-open worker cannot read the shared value")
	}

	edits := []struct {
		c      *Catalog
		r      Requirement
		secret string
	}{
		{a, localA, "local-a-fixture"},
		{b, localB, "local-b-fixture"},
		{b, sharedB, updated},
	}
	start := make(chan struct{})
	results := make(chan error, len(edits))
	for _, edit := range edits {
		go func() {
			<-start
			results <- edit.c.Update(edit.r, Patch{Secret: &edit.secret, AllowSystemScripts: new(true)})
		}()
	}
	close(start)
	for range edits {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}

	if projectValue(t, a.Store, "SHARED_TOKEN") != updated || projectValue(t, a.Store, "LOCAL_TOKEN") != edits[0].secret ||
		projectValue(t, b.Store, "LOCAL_TOKEN") != edits[1].secret {
		t.Fatal("concurrent edits lost a value or mixed up the scopes")
	}
	moved := filepath.Join(t.TempDir(), "moved-project")
	if err := os.Rename(rootB, moved); err != nil {
		t.Fatal(err)
	}
	reopened := openVault(t, moved, account, "")
	if projectValue(t, reopened, "LOCAL_TOKEN") != edits[1].secret || projectValue(t, reopened, "SHARED_TOKEN") != updated {
		t.Fatal("moving the project broke credential resolution")
	}
	movedCatalog := &Catalog{Store: reopened}
	if err := movedCatalog.Clear(manifestRequirement(t, movedCatalog, "SHARED_TOKEN")); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Store.ScriptSecrets().Resolve(sharedA.ID, "secret"); err == nil || projectValue(t, reopened, "LOCAL_TOKEN") != edits[1].secret {
		t.Fatal("clearing a shared entry affected a local entry or left the shared value visible")
	}
}
