//go:build !linux

package filesystem

import (
	"io/fs"
	"os"
	"path/filepath"
	"sync"
)

var folderPublication sync.Mutex

func publishFolder(root *os.Root, parent, stage, target string) error {
	folderPublication.Lock()
	defer folderPublication.Unlock()
	to := filepath.Join(parent, target)
	if _, err := root.Lstat(to); err == nil {
		return fs.ErrExist
	}
	return root.Rename(filepath.Join(parent, stage), to)
}
