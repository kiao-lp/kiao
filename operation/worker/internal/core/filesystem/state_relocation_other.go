//go:build !linux

package filesystem

import (
	"errors"
	"io/fs"
	"os"
)

func filesystemMounts() (stateMounts, error) { return nil, nil }

func renameStateEntry(from, to string) error {
	if _, err := os.Lstat(to); !errors.Is(err, os.ErrNotExist) {
		if err != nil {
			return err
		}
		return os.ErrExist
	}
	return os.Rename(from, to)
}

type stateFileIdentity struct{}

func stateFileLink(fs.FileInfo) (stateFileIdentity, bool) { return stateFileIdentity{}, false }
func restoreStateOwner(string, fs.FileInfo) error         { return nil }
