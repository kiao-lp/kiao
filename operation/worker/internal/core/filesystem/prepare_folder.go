package filesystem

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
)

// PrepareFolder publishes a complete folder once. A failed copy can be retried.
func (s *Storage) PrepareFolder(ctx context.Context, folder string, sources []string) error {
	return s.prepareFolder(ctx, folder, sources, "")
}

// PrepareOwnedFolder records who created a new folder in the same publication as its contents.
func (s *Storage) PrepareOwnedFolder(ctx context.Context, folder string, sources []string, owner string) error {
	s.ownedFolders.Lock()
	defer s.ownedFolders.Unlock()
	return s.prepareFolder(ctx, folder, sources, owner)
}

func (s *Storage) prepareFolder(ctx context.Context, folder string, sources []string, owner string) error {
	root, err := os.OpenRoot(s.Root)
	if err != nil {
		return err
	}
	defer root.Close()

	target := filepath.Clean(NormaliseVirtual(folder))
	gitDir := filepath.Join(physicalPath(s.Root), GitDirName)
	resolve := func(rel string) (string, error) {
		abs, err := s.Resolve(rel)
		if err != nil {
			return "", err
		}
		abs = physicalPath(abs)
		if containsPath(gitDir, abs) {
			return "", fmt.Errorf("the store's Git directory is protected: %s", rel)
		}
		return abs, nil
	}
	absTarget, err := resolve(target)
	if err != nil {
		return err
	}
	if info, err := root.Stat(target); err == nil {
		if !info.IsDir() {
			return fmt.Errorf("%q is not a directory", folder)
		}
		return nil
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}

	entries := make([]string, 0, len(sources))
	names := make(map[string]bool, len(sources))
	for _, link := range sources {
		from := filepath.Clean(NormaliseVirtual(link))
		source, err := resolve(from)
		if err != nil {
			return err
		}
		if containsPath(source, absTarget) {
			return fmt.Errorf("the group folder %q overlaps source %q", folder, link)
		}
		info, err := root.Lstat(from)
		if err != nil {
			return err
		}
		if !info.IsDir() && !info.Mode().IsRegular() {
			return fmt.Errorf("%q is not a regular file or directory", link)
		}
		name := filepath.Base(from)
		if names[name] {
			return fmt.Errorf("more than one group file is named %q", name)
		}
		names[name] = true
		entries = append(entries, from)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	parent := filepath.Dir(target)
	if err := root.MkdirAll(parent, 0o755); err != nil {
		return err
	}
	stage := filepath.Join(parent, ".kiao-copy-"+rand.Text())
	if err := root.Mkdir(stage, 0o755); err != nil {
		return err
	}
	defer root.RemoveAll(stage)
	for _, from := range entries {
		if err := s.copyRootTree(ctx, root, from, filepath.Join(stage, filepath.Base(from))); err != nil {
			return fmt.Errorf("copy %q into %q: %w", from, folder, err)
		}
	}
	if owner != "" {
		if err := writeFolderOwner(root, stage, folderOwner(target, owner)); err != nil {
			return err
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := publishFolder(root, parent, filepath.Base(stage), filepath.Base(target)); err != nil {
		// Another start can finish preparing the same folder while the copy runs.
		if info, statErr := root.Stat(target); statErr == nil && info.IsDir() {
			return nil
		}
		return err
	}
	return nil
}

func (s *Storage) copyRootTree(ctx context.Context, root *os.Root, from, to string) error {
	return fs.WalkDir(root.FS(), filepath.ToSlash(from), func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if !entry.IsDir() && !entry.Type().IsRegular() {
			return nil
		}
		if _, err := s.Resolve(path); err != nil {
			if errors.Is(err, ErrStatePath) && path != filepath.ToSlash(from) {
				if entry.IsDir() {
					return fs.SkipDir
				}
				return nil
			}
			return err
		}
		relative, err := filepath.Rel(from, filepath.FromSlash(path))
		if err != nil {
			return err
		}
		dst := filepath.Join(to, relative)
		if entry.IsDir() {
			return root.MkdirAll(dst, 0o755)
		}
		return copyRootFile(ctx, root, path, dst)
	})
}

func copyRootFile(ctx context.Context, root *os.Root, from, to string) error {
	in, err := root.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	info, err := in.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("%q is no longer a regular file", from)
	}
	out, err := root.OpenFile(to, os.O_WRONLY|os.O_CREATE|os.O_EXCL, info.Mode().Perm())
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(out, in)
	return errors.Join(copyErr, out.Close(), ctx.Err())
}
