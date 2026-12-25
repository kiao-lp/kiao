package content

import (
	"crypto/rand"
	"errors"
	"kiao/worker/internal/core/filesystem"
	"os"
	"path/filepath"
)

// CreateZip stores the same archive as a folder download beside its source.
func (svc *FileService) CreateZip(path string) (ZipResultDto, error) {
	var result ZipResultDto
	dir := filesystem.NormaliseVirtual(path)
	if dir == "" {
		return result, errZipRoot
	}
	if _, err := svc.storage.Resolve(dir); err != nil {
		return result, err
	}
	root, err := os.OpenRoot(svc.storage.Root)
	if err != nil {
		return result, err
	}
	defer root.Close()
	info, err := root.Lstat(dir)
	if err != nil {
		return result, err
	}
	if !info.IsDir() || svc.storage.IsGitDir(dir) {
		return result, filesystem.ErrNotDirectory
	}

	stage := filepath.Join(filepath.Dir(dir), ".kiao-zip-"+rand.Text()+".tmp")
	out, err := root.OpenFile(stage, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return result, err
	}
	defer root.Remove(stage)
	if err := errors.Join(svc.ZipFolder(dir, out), out.Close()); err != nil {
		return result, err
	}

	// Link only the finished file. If another writer won the name, retry
	// with the next copy name without compressing the folder again.
	for {
		dest, err := svc.freeDestination(dir + ".zip")
		if err != nil {
			return result, err
		}
		if err := root.Link(stage, dest); errors.Is(err, os.ErrExist) {
			continue
		} else if err != nil {
			return result, err
		}
		return ZipResultDto{Path: dest}, nil
	}
}
