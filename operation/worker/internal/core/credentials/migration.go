package credentials

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"kiao/credentialstore"
	"kiao/worker/internal/core/filesystem"
)

var oldRootHash = regexp.MustCompile(`^[0-9a-f]{32}$`)

// CheckPrivateDirectory verifies the ownership and permissions of worker account storage.
func CheckPrivateDirectory(path string) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.IsDir() || info.Mode().Perm()&0077 != 0 || !ownedByAccount(info) {
		return errors.New("worker storage requires an account-owned private directory (0700)")
	}
	return nil
}

func (s *Store) migrateVaults(v credentialstore.Vault, discover bool) error {
	dirs := []string{s.LegacyDirectory()}
	type layout struct{ directory, prefix string }
	layouts := []layout{{s.Directory(), ""}}
	if discover {
		layouts = append(layouts, layout{"/var/tmp", credentialstore.LegacyTempPrefix()})
	}
	for _, layout := range layouts {
		entries, err := os.ReadDir(layout.directory)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		for _, entry := range entries {
			hash, hasPrefix := strings.CutPrefix(entry.Name(), layout.prefix)
			if !hasPrefix || !oldRootHash.MatchString(hash) || !entry.IsDir() {
				continue
			}
			dir := filepath.Join(layout.directory, entry.Name())
			if dir != s.LegacyDirectory() && CheckPrivateDirectory(dir) == nil {
				dirs = append(dirs, dir)
			}
		}
	}
	slices.Sort(dirs)
	for _, dir := range slices.Compact(dirs) {
		if err := s.migrateVault(v, dir); err != nil {
			return fmt.Errorf("could not migrate the credential store at %s: %w", dir, err)
		}
	}
	return nil
}

func (s *Store) migrateVault(v credentialstore.Vault, dir string) error {
	path := filepath.Join(dir, credentialstore.LegacyFilename)
	if _, err := os.Lstat(path); errors.Is(err, os.ErrNotExist) {
		return nil
	} else if err != nil {
		return err
	}
	if err := CheckPrivateDirectory(dir); err != nil {
		return err
	}
	release, locked, err := filesystem.AcquireLock(filepath.Join(dir, "credentials.lock"))
	if err != nil {
		return err
	}
	if !locked {
		if dir == s.LegacyDirectory() {
			return errors.New("the previous worker still holds this credential store")
		}
		// An unrelated older installation can finish migrating on its next start.
		return nil
	}
	defer release()
	entries, digest, err := credentialstore.ReadLegacy(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	scope := credentialstore.LegacyScope(dir)
	if imported, ok := v.Imports[scope]; ok {
		if digest != imported {
			return errors.New("the previous credential file changed after its import")
		}
		if err := syncDirectory(s.Directory()); err != nil {
			return err
		}
	} else {
		v.Scoped[scope] = entries
		v.Imports[scope] = digest
		if err := s.save(v); err != nil {
			return err
		}
	}
	// Persist the account directory itself before deleting the only old copy.
	if err := syncDirectory(filepath.Dir(s.Directory())); err != nil {
		return err
	}
	// The retry after a committed import can retire the unchanged source without copying again.
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return syncDirectory(dir)
}
