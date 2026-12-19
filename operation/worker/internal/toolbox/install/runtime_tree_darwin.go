package install

import (
	"errors"
	"os"

	"golang.org/x/sys/unix"
)

func publishRuntimeTree(stage, target string) error {
	err := unix.RenamexNp(stage, target, unix.RENAME_SWAP)
	if errors.Is(err, os.ErrNotExist) {
		return os.Rename(stage, target)
	}
	return err
}
