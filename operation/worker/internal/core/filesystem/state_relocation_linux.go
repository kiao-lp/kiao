package filesystem

import (
	"bufio"
	"fmt"
	"io/fs"
	"os"
	"slices"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

func filesystemMounts() (stateMounts, error) {
	file, err := os.Open("/proc/self/mountinfo")
	if err != nil {
		return nil, fmt.Errorf("cannot verify filesystem mount paths: %w", err)
	}
	defer file.Close()
	unescape := strings.NewReplacer(`\040`, " ", `\011`, "\t", `\012`, "\n", `\134`, "\\")
	var mounts stateMounts
	lines := bufio.NewScanner(file)
	for lines.Scan() {
		fields := strings.Fields(lines.Text())
		separator := slices.Index(fields, "-")
		if separator < 6 || len(fields) <= separator+1 {
			return nil, fmt.Errorf("cannot read mount paths from /proc/self/mountinfo")
		}
		mounts = append(mounts, stateMount{
			device: fields[2], source: unescape.Replace(fields[3]),
			target: unescape.Replace(fields[4]), filesystem: fields[separator+1],
		})
	}
	return mounts, lines.Err()
}

func renameStateEntry(from, to string) error {
	return unix.Renameat2(unix.AT_FDCWD, from, unix.AT_FDCWD, to, unix.RENAME_NOREPLACE)
}

type stateFileIdentity struct {
	device, inode uint64
}

func stateFileLink(info fs.FileInfo) (stateFileIdentity, bool) {
	stat := info.Sys().(*syscall.Stat_t)
	return stateFileIdentity{uint64(stat.Dev), stat.Ino}, stat.Nlink > 1
}

func restoreStateOwner(path string, original fs.FileInfo) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	from, to := original.Sys().(*syscall.Stat_t), info.Sys().(*syscall.Stat_t)
	if from.Uid == to.Uid && from.Gid == to.Gid {
		return nil
	}
	return os.Lchown(path, int(from.Uid), int(from.Gid))
}
