package config

import (
	"fmt"
	"kiao/worker/internal/core/filesystem"
	"os"
	"path/filepath"
	"strings"
)

// ResolvedFolder carries the store path and the filesystem path on this worker.
type ResolvedFolder struct {
	StorePath    string // normalized path relative to the DCMS root. "" selects the root.
	AbsolutePath string // path on the worker host, with symlinks resolved
}

// ResolveFolder resolves a store path to an absolute path, follows symlinks and checks
// containment within the DCMS root.
func (c *Config) ResolveFolder(folder string) (ResolvedFolder, error) {
	root, err := filepath.Abs(c.DCMSRoot)
	if err != nil {
		return ResolvedFolder{}, err
	}
	storePath := filesystem.NormaliseVirtual(folder)
	abs, err := filesystem.NewStorage(root, c.StatePath).Resolve(storePath)
	if err != nil {
		return ResolvedFolder{}, err
	}
	resolved, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return ResolvedFolder{}, fmt.Errorf("%w: %s", os.ErrNotExist, storePath)
	}
	resolvedRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return ResolvedFolder{}, err
	}
	if resolved != resolvedRoot && !strings.HasPrefix(resolved, resolvedRoot+string(filepath.Separator)) {
		return ResolvedFolder{}, filesystem.ErrOutsideRoot
	}
	if !filesystem.IsDir(resolved) {
		return ResolvedFolder{}, fmt.Errorf("%w: %s", filesystem.ErrNotDirectory, storePath)
	}
	return ResolvedFolder{StorePath: storePath, AbsolutePath: resolved}, nil
}

// ContainerWorkspace pins the physical folder only for a profiled conversation.
func (f ResolvedFolder) ContainerWorkspace(profile string) string {
	if profile == "" {
		return ""
	}
	return f.AbsolutePath
}
