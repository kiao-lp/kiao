package config

import (
	"fmt"
	"os"

	"golang.org/x/sys/unix"
)

// A removed directory in the shared /dev/shm namespace can be replaced by another user.
// Check the actual directory before reusing it for plaintext CLI credentials.
func checkPrivateRuntime(path string) error {
	var st unix.Stat_t
	if err := unix.Lstat(path, &st); err != nil {
		return &os.PathError{Op: "lstat", Path: path, Err: err}
	}
	if st.Mode&unix.S_IFMT != unix.S_IFDIR || st.Mode&0077 != 0 || int(st.Uid) != os.Geteuid() {
		return fmt.Errorf("native credential runtime %s must be an owner-only directory owned by the worker", path)
	}
	var fs unix.Statfs_t
	if err := unix.Statfs(path, &fs); err != nil {
		return &os.PathError{Op: "statfs", Path: path, Err: err}
	}
	if fs.Type != unix.TMPFS_MAGIC {
		return fmt.Errorf("native credential runtime %s must be on tmpfs", path)
	}
	return nil
}
