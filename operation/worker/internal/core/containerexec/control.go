package containerexec

import (
	"crypto/rand"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"

	"kiao/worker/internal/core/filesystem"
)

const (
	ControlPathEnv     = "KIAO_WORKER_EXECUTION_CONTROL_PATH"
	HostControlPathEnv = "KIAO_WORKER_DOCKER_HOST_CONTROL_PATH"
	controlPrefix      = ".kiao-execution-"
)

// ControlDirectory is the new private execution directory in both namespaces.
type ControlDirectory struct {
	Worker string
	Host   string
}

// NewControlDirectory creates an empty directory for one execution or launch check.
func NewControlDirectory(root, controlPath, hostControlPath string) (ControlDirectory, error) {
	base := controlPath
	if base == "" {
		base = os.TempDir()
	}
	if !filepath.IsAbs(base) || (hostControlPath != "" && !filepath.IsAbs(hostControlPath)) {
		return ControlDirectory{}, fmt.Errorf("%s and %s must be absolute when set", ControlPathEnv, HostControlPathEnv)
	}
	local, err := physical(base)
	if err != nil {
		return ControlDirectory{}, fmt.Errorf("cannot resolve execution control base %q; check %s: %w", base, ControlPathEnv, err)
	}
	host := hostControlPath
	if host == "" {
		host = local
	}
	name := controlPrefix + strings.ToLower(rand.Text())
	dir := ControlDirectory{Worker: filepath.Join(local, name), Host: filepath.Join(host, name)}
	check := dir.Worker
	if controlPath != "" {
		// A configured base is dedicated to execution controls. An OS temp
		// directory can also be the parent of an unrelated document store.
		check = local
		info, err := os.Stat(local)
		if err != nil || !info.IsDir() || info.Mode().Perm() != 0700 || int(info.Sys().(*syscall.Stat_t).Uid) != os.Geteuid() {
			return ControlDirectory{}, fmt.Errorf("%s %q must be a directory owned by the worker with mode 0700", ControlPathEnv, local)
		}
	}
	if overlap, err := filesystem.OverlappingPath(check, []string{root}); err != nil {
		return ControlDirectory{}, fmt.Errorf("cannot verify execution control base %q: %w", local, err)
	} else if overlap != "" {
		return ControlDirectory{}, fmt.Errorf("execution control path %q overlaps DCMS root %q; set %s to a private directory outside DCMS", check, root, ControlPathEnv)
	}
	if err := os.Mkdir(dir.Worker, 0700); err != nil {
		return ControlDirectory{}, fmt.Errorf("cannot create execution control directory under %q; check %s: %w", local, ControlPathEnv, err)
	}
	return dir, nil
}
