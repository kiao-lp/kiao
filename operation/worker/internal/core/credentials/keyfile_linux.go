package credentials

import (
	"os"
	"strings"

	"golang.org/x/sys/unix"
)

func keyFile(secret string) (*os.File, error) {
	fd, err := unix.MemfdCreate("kiao-git-identity", unix.MFD_CLOEXEC)
	if err != nil {
		return nil, err
	}
	file := os.NewFile(uintptr(fd), "git-identity")
	if err = file.Chmod(0600); err == nil {
		_, err = file.WriteString(strings.TrimSpace(secret) + "\n")
	}
	if err != nil {
		file.Close()
		return nil, err
	}
	return file, nil
}
