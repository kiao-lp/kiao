package filesystem

import (
	"os"

	"golang.org/x/sys/unix"
)

func publishFolder(root *os.Root, parent, stage, target string) error {
	dir, err := root.Open(parent)
	if err != nil {
		return err
	}
	defer dir.Close()
	fd := int(dir.Fd())
	return unix.Renameat2(fd, stage, fd, target, unix.RENAME_NOREPLACE)
}
