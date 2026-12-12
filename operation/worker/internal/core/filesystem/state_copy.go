package filesystem

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
)

func copyStateContents(source, staging string) error {
	entries, err := os.ReadDir(source)
	if err != nil {
		return err
	}
	links := make(map[stateFileIdentity]string)
	for _, entry := range entries {
		name := entry.Name()
		if isStateStage(name) {
			return fmt.Errorf("source contains a reserved relocation name %q", name)
		}
		if err := copyStateEntry(filepath.Join(source, name), filepath.Join(staging, name), links); err != nil {
			return fmt.Errorf("copy %q: %w", name, err)
		}
	}
	return nil
}

func copyStateEntry(source, target string, links map[stateFileIdentity]string) error {
	info, err := os.Lstat(source)
	if err != nil {
		return err
	}
	switch {
	case info.IsDir():
		if err := os.Mkdir(target, stateDirPerm); err != nil {
			return err
		}
		entries, err := os.ReadDir(source)
		if err != nil {
			return err
		}
		for _, entry := range entries {
			name := entry.Name()
			if err := copyStateEntry(filepath.Join(source, name), filepath.Join(target, name), links); err != nil {
				return fmt.Errorf("copy %q: %w", name, err)
			}
		}
		dir, err := os.Open(target)
		if err != nil {
			return err
		}
		defer dir.Close()
		if err := restoreStateAttributes(target, info); err != nil {
			return err
		}
		return dir.Sync()
	case info.Mode().IsRegular():
		key, linked := stateFileLink(info)
		if previous := links[key]; linked && previous != "" {
			return os.Link(previous, target)
		}
		if err := copyStateFile(source, target, info); err != nil {
			return err
		}
		if linked {
			links[key] = target
		}
		return nil
	case info.Mode()&os.ModeSymlink != 0:
		link, err := os.Readlink(source)
		if err != nil {
			return err
		}
		if err := os.Symlink(link, target); err != nil {
			return err
		}
		return restoreStateOwner(target, info)
	default:
		return fmt.Errorf("unsupported worker state entry %q (%s)", source, info.Mode())
	}
}

func copyStateFile(source, target string, info fs.FileInfo) error {
	input, err := os.Open(source)
	if err != nil {
		return err
	}
	defer input.Close()
	output, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(output, input)
	if err == nil {
		err = restoreStateAttributes(target, info)
	}
	if err == nil {
		err = output.Sync()
	}
	return errors.Join(err, output.Close())
}

func restoreStateMode(path string, info fs.FileInfo) error {
	if err := restoreStateOwner(path, info); err != nil {
		return err
	}
	return os.Chmod(path, info.Mode())
}

func restoreStateAttributes(path string, info fs.FileInfo) error {
	if err := restoreStateMode(path, info); err != nil {
		return err
	}
	return os.Chtimes(path, info.ModTime(), info.ModTime())
}

// Cached agent deployments may have read-only directories. Only the transaction's
// discarded trees are made writable, and symlinks are removed without following them.
func removeStateTree(path string) error {
	err := filepath.WalkDir(path, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			info, err := entry.Info()
			if err != nil {
				return err
			}
			return os.Chmod(path, info.Mode()|0o700)
		}
		return nil
	})
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return os.RemoveAll(path)
}

func syncStateDirectories(paths ...string) error {
	for _, path := range paths {
		dir, err := os.Open(path)
		if err != nil {
			return err
		}
		if err := errors.Join(dir.Sync(), dir.Close()); err != nil {
			return err
		}
	}
	return nil
}
