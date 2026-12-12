package containerexec

import (
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"

	"kiao/worker/internal/core/config"
	"kiao/worker/internal/core/filesystem"
)

type workingDirectory struct {
	root, dir string
	private   []string
}

type resolvedMount struct {
	source, relative string
	Target           string `json:"target"`
	Access           string `json:"access"`
}

type WorkspaceLayout struct {
	Directory string
	mounts    []resolvedMount
}

func (l WorkspaceLayout) MountedPath(file string) (string, error) {
	for _, m := range l.mounts {
		rel, err := filepath.Rel(m.source, file)
		if err == nil && filepath.IsLocal(rel) {
			return filepath.Join(m.Target, rel), nil
		}
	}
	return "", errors.New("path is outside the profile mounts")
}

func (l WorkspaceLayout) executionUser() (string, error) {
	for _, m := range l.mounts {
		if m.relative != "." || m.Access != "rw" {
			continue
		}
		info, err := os.Stat(m.source)
		if err != nil {
			return "", fmt.Errorf("cannot determine the owner of mount %q: %w", m.Target, err)
		}
		owner := info.Sys().(*syscall.Stat_t)
		if owner.Uid != 0 {
			group := owner.Gid
			if group == 0 {
				group = 65534
			}
			return fmt.Sprintf("%d:%d", owner.Uid, group), nil
		}
	}
	return User, nil
}

// ResolveLayout uses the same mapping as Start for paths carried into an execution.
func (e *Executor) ResolveLayout(id, revision, dir string) (WorkspaceLayout, error) {
	p, err := e.profileAtRevision(id, revision)
	if err != nil {
		return WorkspaceLayout{}, err
	}
	w, err := e.workingDirectory(dir)
	if err != nil {
		return WorkspaceLayout{}, err
	}
	return w.layout(p)
}

func (w workingDirectory) layout(p Profile) (WorkspaceLayout, error) {
	l := WorkspaceLayout{Directory: WorkspaceDir}
	var explicit bool
	for _, m := range p.Mounts {
		source := filepath.Join(w.dir, m.Folder)
		if m.Source != "" {
			source = filepath.Join(w.root, strings.TrimPrefix(m.Source, "/"))
			explicit = true
		}
		for _, previous := range l.mounts {
			if inside(previous.source, source) || inside(source, previous.source) {
				return WorkspaceLayout{}, fmt.Errorf("mount %q overlaps another mount source", m.target())
			}
		}
		rel, err := filepath.Rel(w.root, source)
		if err != nil || !filepath.IsLocal(rel) {
			return WorkspaceLayout{}, fmt.Errorf("mount %q must use a directory in DCMS", m.target())
		}
		l.mounts = append(l.mounts, resolvedMount{source: source, relative: rel, Target: m.target(), Access: m.Access})
	}
	if dir, err := l.MountedPath(w.dir); err == nil {
		l.Directory = dir
	} else if explicit && w.dir != w.root {
		return WorkspaceLayout{}, errors.New("the task folder is outside the profile mounts")
	}
	return l, nil
}

func inside(parent, child string) bool {
	rel, err := filepath.Rel(parent, child)
	return err == nil && filepath.IsLocal(rel)
}

func physical(dir string) (string, error) {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return "", err
	}
	return filepath.EvalSymlinks(abs)
}

// Resolve the existing prefix of private paths, including a vault yet to be created.
func privatePath(path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	for prefix := abs; ; prefix = filepath.Dir(prefix) {
		resolved, err := filepath.EvalSymlinks(prefix)
		if err == nil {
			suffix, err := filepath.Rel(prefix, abs)
			return filepath.Join(resolved, suffix), err
		}
		if !errors.Is(err, os.ErrNotExist) || prefix == filepath.Dir(prefix) {
			return "", err
		}
	}
}

func (e *Executor) workingDirectory(dir string) (workingDirectory, error) {
	var w workingDirectory
	root, err := physical(e.Root)
	if err != nil {
		return w, err
	}
	real, err := physical(dir)
	if dir == "" || err != nil || !inside(root, real) {
		return w, errors.New("container working directory is outside the DCMS root or unavailable")
	}
	info, err := os.Stat(real)
	if err != nil || !info.IsDir() {
		return w, errors.New("container execution requires a working directory")
	}
	rel, err := filepath.Rel(root, real)
	if err != nil || isControlPath(rel) {
		return w, errors.New("private execution directories cannot be used as a workspace")
	}
	w.root, w.dir = root, real
	for _, path := range append(slices.Clone(e.PrivatePaths), e.StatePath) {
		if path == "" {
			continue
		}
		private, err := privatePath(path)
		if err != nil {
			return w, fmt.Errorf("cannot resolve private worker storage %q: %w", path, err)
		}
		if inside(private, real) {
			return w, errors.New("container working directory is inside private worker storage")
		}
		w.private = append(w.private, private)
	}
	return w, nil
}

// Docker may see the DCMS root under a different absolute path than the worker.
func (w workingDirectory) hostRoot(source string) (string, error) {
	rel, err := filepath.Rel(w.root, w.dir)
	if err != nil {
		return "", err
	}
	root := source
	if rel != "." {
		for range strings.Split(rel, string(filepath.Separator)) {
			root = filepath.Dir(root)
		}
	}
	if !filepath.IsAbs(root) || filepath.Join(root, rel) != source {
		return "", errors.New("invalid Docker host root mapping")
	}
	return root, nil
}

func (w workingDirectory) checkMounts(ctx context.Context, layout WorkspaceLayout) ([]string, error) {
	var checks []string
	excluded := slices.Clone(w.private)
	for _, m := range layout.mounts {
		dcmsPath := "/"
		if m.relative != "." {
			dcmsPath += filepath.ToSlash(m.relative)
		}
		if isControlPath(m.relative) {
			return nil, fmt.Errorf("mount %q source %q is a private execution path; choose a DCMS data directory", m.Target, dcmsPath)
		}
		real, err := physical(m.source)
		if errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("mount %q source %q does not exist in DCMS. Enter the path of an existing directory", m.Target, dcmsPath)
		}
		if err != nil {
			return nil, fmt.Errorf("cannot open DCMS source %q for mount %q: %w", dcmsPath, m.Target, err)
		}
		if real != m.source {
			return nil, fmt.Errorf("mount %q source %q contains a symbolic link. Enter the directory's DCMS path", m.Target, dcmsPath)
		}
		overlap, err := filesystem.OverlappingPath(real, excluded)
		if err != nil {
			return nil, fmt.Errorf("cannot verify private storage boundaries for mount %q: %w", m.Target, err)
		}
		if slices.Contains(w.private, overlap) {
			return nil, fmt.Errorf("mount %q source %q overlaps private worker storage at %q; keep it outside the mounted tree", m.Target, dcmsPath, overlap)
		}
		if overlap != "" {
			return nil, fmt.Errorf("mount %q source %q overlaps another mount source at %q", m.Target, dcmsPath, overlap)
		}
		excluded = append(excluded, real)
		info, err := os.Stat(real)
		if err != nil || !info.IsDir() {
			return nil, fmt.Errorf("mount %q source %q must be a directory in DCMS", m.Target, dcmsPath)
		}
		// Bind mounts can carry live Unix sockets even when read-only. Only
		// ordinary file trees belong in a profile. Symlinks resolve in the container.
		err = filepath.WalkDir(real, func(path string, entry fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			rel, _ := filepath.Rel(w.root, path)
			if strings.HasPrefix(entry.Name(), controlPrefix) || (m.relative == "." && isStateVestige(filepath.ToSlash(rel), entry.Name())) {
				return fmt.Errorf("private worker remnant at DCMS path %q; move it outside DCMS before mounting this tree", "/"+filepath.ToSlash(rel))
			}
			if entry.Type() & ^(fs.ModeDir|fs.ModeSymlink) != 0 {
				return fmt.Errorf("special file at DCMS path %q; mount a tree containing only files, directories and symlinks", "/"+filepath.ToSlash(rel))
			}
			return ctx.Err()
		})
		if err != nil {
			return nil, fmt.Errorf("cannot use mount %q: %w", m.Target, err)
		}
		checks = append(checks, m.Access, m.Target, MountIdentity(info))
	}
	return checks, nil
}

func isControlPath(rel string) bool {
	for part := range strings.SplitSeq(filepath.ToSlash(rel), "/") {
		if strings.HasPrefix(part, controlPrefix) {
			return true
		}
	}
	return false
}

func isStateVestige(rel, name string) bool {
	if filesystem.IsStateRelocationEntry(name) {
		return true
	}
	switch rel {
	case config.StateDirName, ".kiao/conversations", ".kiao/claude-trust.json", ".kiao/migrations.json", ".kiao/migrations.lock",
		".kiao/" + filesystem.StateLockFile, "config/quickcms.json", "config/quickcms-view-state.json":
		return true
	}
	// A nested store may have live state as well. Its lock distinguishes the
	// state directory from a checked-in configuration example.
	return name == filesystem.StateLockFile && filepath.Base(filepath.Dir(rel)) == config.StateDirName
}

func (l WorkspaceLayout) mountArgs(hostRoot string) []string {
	var args []string
	for _, m := range l.mounts {
		args = append(args, "--mount", BindMount(filepath.Join(hostRoot, m.relative), m.Target, m.Access == "ro"))
	}
	return args
}

func MountIdentity(info fs.FileInfo) string {
	stat := info.Sys().(*syscall.Stat_t)
	return fmt.Sprintf("%d:%d", stat.Dev, stat.Ino)
}

func BindMount(source, target string, readonly bool) string {
	fields := []string{"type=bind", "source=" + source, "target=" + target, "bind-recursive=disabled"}
	if readonly {
		fields = append(fields, "readonly")
	}
	var b strings.Builder
	w := csv.NewWriter(&b)
	_ = w.Write(fields)
	w.Flush()
	return strings.TrimSuffix(b.String(), "\n")
}

// The trusted image verifies the *mounted* inode on the daemon host, including
// its actual rights under the job UID. Only then can user code produce an exit code.
const checkMounts = `mount_index=0
bootstrap_fail() {
	printf '%s %s\n' "$1" "$mount_index" > /run/kiao/started
	exit 125
}
while [ "$1" != -- ]; do
	command -v stat >/dev/null || bootstrap_fail no-stat
	identity=$(stat -c '%d:%i' "$2") || bootstrap_fail stat
	test "$identity" = "$3" || bootstrap_fail identity
	test -r "$2" && test -x "$2" || bootstrap_fail read
	if [ "$1" = rw ]; then
		command -v mktemp >/dev/null && command -v rm >/dev/null || bootstrap_fail no-write-tools
		file=$(mktemp "$2/.kiao-write-XXXXXXXX") || bootstrap_fail write
		rm "$file" || bootstrap_fail cleanup
	fi
	mount_index=$((mount_index + 1))
	shift 3
done
shift
printf 'ready\n' > /run/kiao/started || exit 125
`
