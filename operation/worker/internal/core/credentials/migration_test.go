package credentials

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"kiao/credentialstore"
	"kiao/worker/internal/core/filesystem"
)

func makeLegacyVault(t *testing.T, dir string, entries map[string]record) (string, []byte) {
	t.Helper()
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	encoded, err := credentialstore.EncodeLegacy(entries)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, credentialstore.LegacyFilename)
	if err := os.WriteFile(path, encoded, 0600); err != nil {
		t.Fatal(err)
	}
	return path, encoded
}

func openVault(t *testing.T, root, account, legacy string) *Store {
	t.Helper()
	s, err := Open(root, account, legacy)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestAccountVaultMigrationKeepsConflictingBindingsOnRetry(t *testing.T) {
	base := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", base)
	account := filepath.Join(base, "kiao", "credentials")
	rootA, rootB := t.TempDir(), t.TempDir()
	locA, err := credentialstore.Locate(rootA, account, "")
	if err != nil {
		t.Fatal(err)
	}
	locB, err := credentialstore.Locate(rootB, account, "")
	if err != nil {
		t.Fatal(err)
	}

	id := PiPrefix + "same"
	first := record{Values: Values{Secret: "first-fixture"}, Revision: 3, Tested: true}
	second := record{Values: Values{Secret: "second-fixture"}, Revision: 7}
	pathA, encodedA := makeLegacyVault(t, locA.LegacyDirectory, map[string]record{id: first})
	pathB, _ := makeLegacyVault(t, locB.LegacyDirectory, map[string]record{id: second, ResourceManager: {
		Values: Values{URL: "https://manager.example.test", Secret: "service-fixture"}, Revision: 4,
	}})
	a := openVault(t, rootA, account, "")
	if _, err := os.Stat(pathB); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("opening the first worker did not retire the unopened root's old vault", err)
	}
	b := openVault(t, rootB, account, "")
	if a.path != b.path || a.get(id) != first || b.get(id) != second || b.Values(ResourceManager).URL == "" || a.Values(ResourceManager).URL != "" {
		t.Fatal("migration lost an association or shared an instance's connection")
	}

	// Restore the exact old ciphertext to model an interruption between commit and cleanup.
	if err := os.WriteFile(pathA, encodedA, 0600); err != nil {
		t.Fatal(err)
	}
	edited := Values{Secret: "edited-fixture"}
	if err := a.Put(id, edited); err != nil {
		t.Fatal(err)
	}
	restarted := openVault(t, rootA, account, "")
	if restarted.Values(id) != edited || b.get(id) != second {
		t.Fatal("retry reapplied a migrated value or rewrote another root's binding")
	}
	if _, err := os.Stat(pathA); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("retry left the retired source in place", err)
	}
}

func TestMigrationWaitsForPreviousWriterOfConfiguredVault(t *testing.T) {
	account := filepath.Join(t.TempDir(), "account")
	old := filepath.Join(t.TempDir(), "previous")
	root := t.TempDir()
	original := record{Values: Values{Secret: "legacy-fixture"}, Revision: 6, Seed: true}
	path, _ := makeLegacyVault(t, old, map[string]record{Confluence: original})
	unlock, locked, err := filesystem.AcquireLock(filepath.Join(old, "credentials.lock"))
	if err != nil || !locked {
		t.Fatal("could not simulate a previous worker", err)
	}
	_, openErr := Open(root, account, old)
	unlock()
	if openErr == nil {
		t.Fatal("accepted a source still open by a previous worker")
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatal("retired a source before committing it", err)
	}
	if got := openVault(t, root, account, old).get(Confluence); got != original {
		t.Fatal("a retry did not import the configured source")
	}
}
