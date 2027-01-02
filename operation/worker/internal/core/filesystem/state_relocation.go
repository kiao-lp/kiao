package filesystem

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"kiao/worker/internal/core/config"
	"kiao/worker/internal/core/logging"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

var stateStageName = regexp.MustCompile(`^\.kiao-state-move(d)?-[0-9a-f]{16}-[0-9]+$`)

const (
	stateStagePrefix = ".kiao-state-move-"
	stateDonePrefix  = ".kiao-state-moved-"
	stateRetiredDir  = ".kiao-config.relocating"
)

// IsStateRelocationEntry identifies private names used by the state move.
func IsStateRelocationEntry(name string) bool {
	return name == stateRetiredDir || strings.HasPrefix(name, stateStagePrefix) || strings.HasPrefix(name, stateDonePrefix)
}

type StateLocation int

const (
	AllowLegacyState StateLocation = iota
	RequireExternalState
	RequireMountedState
)

// LockWorkerState prepares the state directory and returns its locked state.lock file.
// The file's parent is the resolved state directory. Close the file to release the lock.
func LockWorkerState(dcmsRoot, statePath string, location StateLocation) (_ *os.File, err error) {
	defer func() {
		if err != nil {
			err = fmt.Errorf("worker state %q → %q: %w", config.DefaultStatePath(dcmsRoot), statePath, err)
		}
	}()
	if !filepath.IsAbs(statePath) {
		return nil, errors.New("KIAO_WORKER_STATE_PATH must be absolute")
	}
	root, err := filepath.EvalSymlinks(dcmsRoot)
	if err != nil {
		return nil, err
	}
	root, err = filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	if info, err := os.Stat(root); err != nil || !info.IsDir() {
		return nil, fmt.Errorf("DCMS root %q is not a directory", root)
	}
	statePath = filepath.Clean(statePath)
	legacy := location == AllowLegacyState && statePath == config.DefaultStatePath(dcmsRoot)
	state, err := resolveStateDestination(statePath)
	if err != nil {
		return nil, err
	}
	relocation := stateRelocation{root: root, state: state}
	if legacy {
		// An older invocation must not create a fresh state while an external move is pending.
		if _, err := os.Lstat(filepath.Join(root, stateRetiredDir)); !errors.Is(err, os.ErrNotExist) {
			return nil, errors.New("state relocation is pending; restart with the external state directory")
		}
	} else {
		if containsPath(root, state) || containsPath(state, root) {
			return nil, fmt.Errorf("DCMS root %q overlaps resolved state directory %q", root, state)
		}
		mounts, err := filesystemMounts()
		if err != nil {
			return nil, err
		}
		if mounts.overlap(root, state) {
			return nil, fmt.Errorf("DCMS root %q overlaps state directory %q through a filesystem mount", root, state)
		}
		if location == RequireMountedState && !mounts.onVolume(state) {
			return nil, fmt.Errorf("mount a persistent volume at %q or a parent before starting kiao", state)
		}
		relocation.mounts = mounts
	}
	if err := ensureStateDirectory(state, !legacy); err != nil {
		return nil, err
	}
	lock, err := lockStateDirectory(state)
	if err != nil {
		return nil, err
	}
	defer func() {
		if err != nil {
			lock.Close()
		}
	}()
	if legacy {
		err = EnsureStateDir(root, state)
	} else {
		err = relocation.run(lock)
	}
	if err != nil {
		return nil, err
	}
	return lock, nil
}

func ensureStateDirectory(path string, durable bool) error {
	if !durable {
		return os.MkdirAll(path, stateDirPerm)
	}
	info, err := os.Stat(path)
	if err == nil {
		if info.IsDir() {
			return nil
		}
		return fmt.Errorf("%q is not a directory", path)
	}
	if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	parent := filepath.Dir(path)
	if err := ensureStateDirectory(parent, true); err != nil {
		return err
	}
	if err := os.Mkdir(path, stateDirPerm); err != nil && !errors.Is(err, os.ErrExist) {
		return err
	}
	return syncStateDirectories(parent)
}

// Check aliases even when the destination has yet to be created. A dangling symlink is
// an invalid destination, as is an existing prefix we cannot resolve.
func resolveStateDestination(path string) (string, error) {
	for prefix := path; ; prefix = filepath.Dir(prefix) {
		resolved, err := filepath.EvalSymlinks(prefix)
		if err == nil {
			suffix, err := filepath.Rel(prefix, path)
			return filepath.Join(resolved, suffix), err
		}
		if !errors.Is(err, os.ErrNotExist) || prefix == filepath.Dir(prefix) {
			return "", err
		}
		if _, statErr := os.Lstat(prefix); !errors.Is(statErr, os.ErrNotExist) {
			return "", err
		}
	}
}

func lockStateDirectory(path string) (*os.File, error) {
	lockPath := filepath.Join(path, StateLockFile)
	lock, err := openLock(lockPath)
	if err != nil {
		return nil, err
	}
	if lock == nil {
		return nil, fmt.Errorf("%q is still in use by another worker; stop it and retry", path)
	}
	locked, statErr := lock.Stat()
	current, pathErr := os.Lstat(lockPath)
	if statErr != nil || pathErr != nil || !os.SameFile(locked, current) {
		lock.Close()
		return nil, fmt.Errorf("lock at %q changed during startup; retry", lockPath)
	}
	return lock, nil
}

type stateRelocation struct {
	root, state string
	mounts      stateMounts
}

func (m stateRelocation) stagingPrefix(prefix string) string {
	digest := sha256.Sum256([]byte(m.root))
	return fmt.Sprintf("%s%x-", prefix, digest[:8])
}

func (m stateRelocation) run(lock *os.File) error {
	source := filepath.Join(m.root, config.StateDirName)
	retiredParent := filepath.Join(m.root, stateRetiredDir)
	hasSource, err := stateDirectoryExists(source)
	if err != nil {
		return err
	}
	hasRetiredParent, err := stateDirectoryExists(retiredParent)
	if err != nil {
		return err
	}
	stage, committed, occupied, err := m.destinationContents()
	if err != nil {
		return err
	}
	if hasSource && occupied {
		return errors.New("destination already contains worker state; retain both directories and choose an empty destination")
	}
	if hasRetiredParent && stage == "" {
		return fmt.Errorf("interrupted relocation at %q belongs to another destination; reconnect the original state directory", retiredParent)
	}
	if stage == "" && !hasSource {
		return nil
	}

	retiredName := filepath.Base(stage)
	if committed {
		retiredName = stateStagePrefix + strings.TrimPrefix(retiredName, stateDonePrefix)
	}
	retired := filepath.Join(retiredParent, retiredName)
	hasRetired := false
	if hasRetiredParent {
		entries, err := os.ReadDir(retiredParent)
		if err != nil {
			return err
		}
		if len(entries) != 0 {
			if len(entries) != 1 || entries[0].Name() != retiredName || !entries[0].IsDir() {
				return fmt.Errorf("interrupted relocation at %q belongs to another destination; reconnect the original state directory", retiredParent)
			}
			hasRetired = true
		}
	}
	if hasSource && (hasRetired || committed) {
		return fmt.Errorf("worker state has reappeared alongside %q; retain both directories and stop the older worker", retired)
	}
	if stage != "" && m.mounts.within(stage) {
		return fmt.Errorf("relocation staging directory %q is or contains a mount", stage)
	}

	switch {
	case hasSource:
		if m.mounts.within(source) {
			return fmt.Errorf("%q is or contains a mount; move the state from an unmounted directory", source)
		}
		sourceLock, err := lockStateDirectory(source)
		if err != nil {
			return err
		}
		defer sourceLock.Close()

		// While the original name exists the source is authoritative. An unfinished copy
		// can be discarded even if an earlier worker updated the source after interruption.
		if hasRetiredParent {
			if err := os.Remove(retiredParent); err != nil {
				return err
			}
			if err := syncStateDirectories(m.root); err != nil {
				return err
			}
		}
		if stage != "" {
			if err := removeStateTree(stage); err != nil {
				return err
			}
		}
		stage, err = os.MkdirTemp(m.state, m.stagingPrefix(stateStagePrefix))
		if err != nil {
			return err
		}
		retired = filepath.Join(retiredParent, filepath.Base(stage))
		logging.LogMain.Info("relocating worker state", "from", source, "to", m.state)
		if err := copyStateContents(source, stage); err != nil {
			return err
		}
		if err := syncStateDirectories(stage, m.state, filepath.Dir(m.state)); err != nil {
			return err
		}
		if err := os.MkdirAll(retiredParent, stateDirPerm); err != nil {
			return err
		}
		if err := renameStateEntry(source, retired); err != nil {
			return err
		}
	case hasRetired:
		if m.mounts.within(retiredParent) {
			return fmt.Errorf("%q is or contains a mount; reconnect the original document volume", retiredParent)
		}
		sourceLock, err := lockStateDirectory(retired)
		if err != nil {
			return err
		}
		defer sourceLock.Close()
	case !committed:
		return errors.New("the original state is missing; reconnect the original document volume before retrying")
	}

	if hasSource || hasRetired {
		if err := syncStateDirectories(retiredParent, m.root); err != nil {
			return err
		}
		if !committed {
			if err := m.publish(stage, retired, lock); err != nil {
				return err
			}
			done := filepath.Join(m.state, stateDonePrefix+strings.TrimPrefix(filepath.Base(stage), stateStagePrefix))
			if err := renameStateEntry(stage, done); err != nil {
				return err
			}
			stage = done
			if err := syncStateDirectories(m.state); err != nil {
				return err
			}
		}
		if err := removeStateTree(retired); err != nil {
			return err
		}
		if err := syncStateDirectories(retiredParent); err != nil {
			return err
		}
	}
	if hasSource || hasRetiredParent {
		if err := os.Remove(retiredParent); err != nil {
			return err
		}
		if err := syncStateDirectories(m.root); err != nil {
			return err
		}
	}
	if err := os.Remove(stage); err != nil {
		return err
	}
	if err := syncStateDirectories(m.state); err != nil {
		return err
	}
	logging.LogMain.Info("worker state relocated", "from", source, "to", m.state)
	return nil
}

func stateDirectoryExists(path string) (bool, error) {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !info.IsDir() {
		return false, fmt.Errorf("%q must be a directory, without a symlink", path)
	}
	return true, nil
}

func (m stateRelocation) destinationContents() (stage string, committed, occupied bool, err error) {
	entries, err := os.ReadDir(m.state)
	if err != nil {
		return "", false, false, err
	}
	for _, entry := range entries {
		name := entry.Name()
		switch {
		case name == StateLockFile:
			info, err := entry.Info()
			if err != nil {
				return "", false, false, err
			}
			occupied = occupied || info.Size() > 0
		case isStateStage(name) && entry.IsDir():
			if !strings.HasPrefix(name, m.stagingPrefix(stateStagePrefix)) &&
				!strings.HasPrefix(name, m.stagingPrefix(stateDonePrefix)) {
				return "", false, false, errors.New("destination has an interrupted relocation for another DCMS root; reconnect the original document volume")
			}
			if stage != "" {
				return "", false, false, errors.New("multiple interrupted state copies; preserve them and restore one matching source and destination")
			}
			stage = filepath.Join(m.state, name)
			committed = strings.HasPrefix(name, stateDonePrefix)
		default:
			occupied = true
		}
	}
	return stage, committed, occupied, nil
}

func isStateStage(name string) bool {
	return stateStageName.MatchString(name)
}

func (m stateRelocation) publish(stage, retired string, lock *os.File) error {
	entries, err := os.ReadDir(stage)
	if err != nil || len(entries) == 0 {
		return err
	}
	// The staged lock file stays until every other entry and the directory mode are
	// durable. Renaming entries individually also works when state is a volume root.
	for _, entry := range entries {
		name := entry.Name()
		if name == StateLockFile {
			continue
		}
		if err := renameStateEntry(filepath.Join(stage, name), filepath.Join(m.state, name)); err != nil {
			return fmt.Errorf("publish %q: %w", name, err)
		}
	}
	stagedLock := filepath.Join(stage, StateLockFile)
	if err := restoreStateLock(stagedLock, lock); err != nil {
		return err
	}
	info, err := os.Stat(retired)
	if err != nil {
		return err
	}
	if err := restoreStateMode(m.state, info); err != nil {
		return err
	}
	if err := syncStateDirectories(m.state, stage); err != nil {
		return err
	}
	if err := os.Remove(stagedLock); err != nil {
		return err
	}
	return syncStateDirectories(stage)
}

// Keep the destination's flock inode while adopting the old file's contents and mode.
func restoreStateLock(path string, lock *os.File) error {
	src, err := os.Open(path)
	if err != nil {
		return err
	}
	defer src.Close()
	info, err := src.Stat()
	if err != nil {
		return err
	}
	if err := lock.Truncate(0); err != nil {
		return err
	}
	if _, err := io.Copy(lock, src); err != nil {
		return err
	}
	if err := restoreStateMode(lock.Name(), info); err != nil {
		return err
	}
	return lock.Sync()
}
