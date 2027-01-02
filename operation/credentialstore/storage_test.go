package credentialstore

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLocateKeepsAccountAndLegacyDirectoriesOutsideDocuments(t *testing.T) {
	parent := t.TempDir()
	root := filepath.Join(parent, "documents")
	if err := os.Mkdir(root, 0700); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(parent, "alias")
	if err := os.Symlink(root, link); err != nil {
		t.Fatal(err)
	}
	dangling := filepath.Join(parent, "dangling")
	if err := os.Symlink(filepath.Join(root, "future"), dangling); err != nil {
		t.Fatal(err)
	}
	outside := filepath.Join(parent, "private")
	for _, unsafe := range []string{"relative", root, parent, filepath.Join(link, "new"), dangling} {
		if _, err := Locate(root, unsafe, outside); err == nil {
			t.Errorf("accepted account directory %q", unsafe)
		}
		if _, err := Locate(root, outside, unsafe); err == nil {
			t.Errorf("accepted legacy directory %q", unsafe)
		}
	}
	if _, err := Locate(link, outside, filepath.Join(parent, "legacy")); err != nil {
		t.Fatalf("refused independent directories beside the document root: %v", err)
	}
}

func TestLoadRejectsExposedOrIndirectAccountFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, Filename)
	empty, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	empty.Put("", "example", Record{Revision: 1})
	data, err := empty.Encode()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	if v, err := Load(path); err != nil || v.Shared["example"].Revision != 1 {
		t.Fatalf("private file did not round-trip: %v", err)
	}
	link := filepath.Join(dir, "link")
	if err := os.Symlink(path, link); err != nil {
		t.Fatal(err)
	}
	if v, err := Load(link); err == nil || len(v.Shared) != 0 {
		t.Fatal("loaded credentials through a symbolic link")
	}
	if err := os.Chmod(path, 0640); err != nil {
		t.Fatal(err)
	}
	if v, err := Load(path); err == nil || len(v.Shared) != 0 {
		t.Fatal("loaded credentials from a group-readable file")
	}
}

func TestLoadRejectsIncompleteVaultWithoutReturningRecords(t *testing.T) {
	path := filepath.Join(t.TempDir(), Filename)
	v := Vault{Shared: map[string]Record{"example": {Revision: 1}}, Scoped: map[string]map[string]Record{}}
	data, err := v.Encode()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	if loaded, err := Load(path); err == nil || loaded.Shared != nil || loaded.Scoped != nil {
		t.Fatal("missing import history exposed a partial vault")
	}
}
