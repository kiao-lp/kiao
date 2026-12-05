package credentials

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func writeManifest(t *testing.T, root, projectID string) {
	t.Helper()
	data := fmt.Sprintf(`{"version":1,"projectId":%q,"credentials":[
		{"name":"SHARED_TOKEN","scope":"shared"},
		{"name":"LOCAL_TOKEN","scope":"local"}
	]}`, projectID)
	if err := os.WriteFile(filepath.Join(root, ProjectManifestFile), []byte(data), 0644); err != nil {
		t.Fatal(err)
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
	m, err := s.ProjectManifest()
	if err != nil {
		t.Fatal(err)
	}
	snapshot, err := s.Snapshot()
	if err != nil {
		t.Fatal(err)
	}
	v, ok := snapshot.ProjectValues(m, ProjectPrefix+name)
	if !ok {
		t.Fatal("project declaration is missing", name)
	}
	return v.Secret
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
	if err := a.Update(sharedA, Patch{Secret: &initial}); err != nil {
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
			results <- edit.c.Update(edit.r, Patch{Secret: &edit.secret})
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
	if projectValue(t, a.Store, "SHARED_TOKEN") != "" || projectValue(t, reopened, "LOCAL_TOKEN") != edits[1].secret {
		t.Fatal("clearing a shared entry affected a local entry or left the shared value visible")
	}
}
