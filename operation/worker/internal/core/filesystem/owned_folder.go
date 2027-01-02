package filesystem

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
)

const folderOwnerFile = ".kiao-folder-owner"

func folderOwner(path, owner string) string { return owner + "\n" + filepath.ToSlash(path) }

func writeFolderOwner(root *os.Root, dir, content string) error {
	file, err := root.OpenFile(filepath.Join(dir, folderOwnerFile), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	_, err = file.WriteString(content)
	return errors.Join(err, file.Close())
}

// DeleteOwnedFolder removes a folder at its original path if its recorded owner matches.
func (s *Storage) DeleteOwnedFolder(ctx context.Context, folder, owner string) error {
	s.ownedFolders.Lock()
	defer s.ownedFolders.Unlock()

	target := filepath.Clean(NormaliseVirtual(folder))
	if target == "." || owner == "" {
		return nil
	}
	root, err := os.OpenRoot(s.Root)
	if err != nil {
		return err
	}
	defer root.Close()
	info, err := root.Lstat(target)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return nil
	}
	dir, err := root.OpenRoot(target)
	if err != nil {
		return err
	}
	defer dir.Close()
	proof := folderOwner(target, owner)
	marker, err := dir.Lstat(folderOwnerFile)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if !marker.Mode().IsRegular() || marker.Size() != int64(len(proof)) {
		return nil
	}
	found, err := dir.ReadFile(folderOwnerFile)
	if err != nil || string(found) != proof {
		return err
	}
	if _, err := s.ResolveForRemoval(target); err != nil {
		return err
	}
	entries, err := fs.ReadDir(dir.FS(), ".")
	if err != nil {
		return err
	}
	// Keep the ownership record in place until all content has been removed.
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		if entry.Name() != folderOwnerFile {
			if err := dir.RemoveAll(entry.Name()); err != nil {
				return err
			}
		}
	}
	if err := dir.Remove(folderOwnerFile); err != nil {
		return err
	}
	if err := root.Remove(target); err != nil {
		return errors.Join(err, writeFolderOwner(dir, ".", proof))
	}
	return nil
}
