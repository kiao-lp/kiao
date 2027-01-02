package filesystem

import (
	"errors"
	"fmt"
	"os"
	"syscall"
)

// AcquireLock takes an exclusive, non-blocking advisory lock on path using flock.
// The release closure drops the lock and closes the file.
func AcquireLock(path string) (release func(), locked bool, err error) {
	f, err := openLock(path)
	if f == nil {
		return func() {}, false, err
	}
	return func() { f.Close() }, true, nil
}

// The descriptor also pins the inode when state is moved while locked.
func openLock(path string) (*os.File, error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0o644)
	if err != nil {
		return nil, err
	}
	if info, err := f.Stat(); err != nil || !info.Mode().IsRegular() {
		f.Close()
		return nil, fmt.Errorf("%q is not a regular lock file", path)
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		f.Close()
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil, nil
		}
		return nil, err
	}
	return f, nil
}
