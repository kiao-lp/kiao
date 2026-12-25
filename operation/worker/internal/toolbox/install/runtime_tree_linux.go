package install

import (
	"errors"
	"os"

	"golang.org/x/sys/unix"
)

// Exchange leaves the previous release in the staging directory for cleanup. Every
// lookup through the stable project path sees a complete installation.
func publishRuntimeTree(stage, target string) error {
	err := unix.Renameat2(unix.AT_FDCWD, stage, unix.AT_FDCWD, target, unix.RENAME_EXCHANGE)
	if errors.Is(err, os.ErrNotExist) {
		return os.Rename(stage, target)
	}
	return err
}
