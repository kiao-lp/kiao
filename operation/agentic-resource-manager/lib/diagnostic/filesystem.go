package diagnostic

import (
	"errors"
	"io/fs"
	"syscall"
)

func Filesystem(err error) string {
	switch {
	case errors.Is(err, syscall.ENOSPC), errors.Is(err, syscall.EDQUOT):
		return "The resource manager ran out of storage. Free space on its machine."
	case errors.Is(err, fs.ErrPermission), errors.Is(err, syscall.EROFS):
		return "The resource manager could not access a file. Check permissions on the resource or cache directory."
	case errors.Is(err, fs.ErrNotExist):
		return "A required file is missing. Check the resource's files and dependencies on the resource manager's machine."
	default:
		return ""
	}
}
