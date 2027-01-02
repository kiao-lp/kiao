//go:build linux

package filesystem

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

func TestExternalWorkerStateSurvivesRestart(t *testing.T) {
	root, state := t.TempDir(), t.TempDir()
	legacy := filepath.Join(root, ".kiao-config")
	history := "conversations/conv-123/transcript.jsonl"
	contents := map[string]string{
		".gitignore":               "*\n",
		"container-profiles.json":  "{\"version\":1}",
		"files-migrations.json":    "{\"version\":2}",
		"files-migrations.lock":    "",
		"hybridflow-spool.jsonl":   "{}\n",
		"runner.json":              "{\"runnerId\":\"saved-runner\"}",
		"logs/run.jsonl":           "{\"state\":\"done\"}\n",
		"claude/.claude/CLAUDE.md": "User memory\n",
		history:                    "{\"role\":\"user\"}\n",
		StateLockFile:              "old lock contents",
	}
	for name, body := range contents {
		mustWrite(t, filepath.Join(legacy, name), body)
	}
	readOnly := filepath.Join(legacy, "agentic-packages", "cached")
	t.Cleanup(func() {
		_ = os.Chmod(readOnly, 0o700)
		_ = os.Chmod(filepath.Join(state, "agentic-packages", "cached"), 0o700)
	})
	mustWrite(t, filepath.Join(readOnly, "data"), "cached deployment")
	if err := os.Chmod(readOnly, 0o500); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(legacy, 0o710); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(filepath.Join(legacy, history), 0o640); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("runner.json", filepath.Join(legacy, "link")); err != nil {
		t.Fatal(err)
	}
	if err := os.Link(filepath.Join(legacy, "runner.json"), filepath.Join(legacy, "hardlink")); err != nil {
		t.Fatal(err)
	}

	lock, err := LockWorkerState(root, state, RequireExternalState)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { lock.Close() })
	for name, want := range contents {
		assertStateContents(t, filepath.Join(state, name), want)
	}
	for path, want := range map[string]os.FileMode{
		state: 0o710, filepath.Join(state, history): 0o640, filepath.Join(state, "agentic-packages", "cached"): 0o500,
	} {
		info, err := os.Stat(path)
		if err != nil || info.Mode().Perm() != want {
			t.Errorf("mode of %s = %v, want %v (err %v)", path, info, want, err)
		}
	}
	if link, err := os.Readlink(filepath.Join(state, "link")); err != nil || link != "runner.json" {
		t.Fatalf("relocated symlink = %q, %v", link, err)
	}
	runner, err := os.Stat(filepath.Join(state, "runner.json"))
	if err != nil {
		t.Fatal(err)
	}
	hardlink, err := os.Stat(filepath.Join(state, "hardlink"))
	if err != nil || !os.SameFile(runner, hardlink) {
		t.Fatalf("relocated hard link = %v, %v", hardlink, err)
	}
	assertRelocationFinished(t, root, state)
	lock.Close()

	const updated = "{\"runnerId\":\"after-first-start\"}"
	mustWrite(t, filepath.Join(state, "runner.json"), updated)
	restarted, err := LockWorkerState(root, state, RequireExternalState)
	if err != nil {
		t.Fatal(err)
	}
	defer restarted.Close()
	assertStateContents(t, filepath.Join(state, "runner.json"), updated)
	assertRelocationFinished(t, root, state)
}

func TestExternalWorkerStateRejectsActiveLock(t *testing.T) {
	for _, active := range []string{"source", "destination"} {
		t.Run(active, func(t *testing.T) {
			root, state := t.TempDir(), t.TempDir()
			source := filepath.Join(root, ".kiao-config")
			mustWrite(t, filepath.Join(source, "runner.json"), "existing runner")
			lockDir := source
			if active == "destination" {
				lockDir = state
			}
			release, locked, err := AcquireLock(filepath.Join(lockDir, StateLockFile))
			if err != nil || !locked {
				t.Fatalf("lock fixture: %v %v", locked, err)
			}
			defer release()

			assertRelocationError(t, root, state, "still in use")
			assertStateContents(t, filepath.Join(source, "runner.json"), "existing runner")
			if _, err := os.Stat(filepath.Join(state, "runner.json")); !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("destination was modified: %v", err)
			}
		})
	}
}

func TestExternalWorkerStateRejectsDestinationConflict(t *testing.T) {
	for _, destinationFile := range []string{"runner.json", StateLockFile, stateStagePrefix + "other/files.json"} {
		t.Run(destinationFile, func(t *testing.T) {
			root, state := t.TempDir(), t.TempDir()
			legacyFile := filepath.Join(root, ".kiao-config", "runner.json")
			stateFile := filepath.Join(state, destinationFile)
			mustWrite(t, legacyFile, "old runner")
			mustWrite(t, stateFile, "independent state")

			assertRelocationError(t, root, state, "destination already contains worker state")
			assertStateContents(t, legacyFile, "old runner")
			assertStateContents(t, stateFile, "independent state")
		})
	}
}

func TestExternalWorkerStateRejectsPhysicalOverlap(t *testing.T) {
	base := t.TempDir()
	root := filepath.Join(base, "store")
	mustWrite(t, filepath.Join(root, "document.md"), "# Document")
	alias := filepath.Join(base, "shortcut")
	if err := os.Symlink(root, alias); err != nil {
		t.Fatal(err)
	}
	for _, state := range []string{base, root, filepath.Join(root, ".kiao-config"), filepath.Join(alias, "missing", "state")} {
		assertRelocationError(t, root, state, "overlaps")
	}
	if _, err := os.Stat(filepath.Join(root, "missing")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("rejected destination was created: %v", err)
	}
}

func TestInterruptedStateBelongsToItsDocumentRoot(t *testing.T) {
	root, other, state := t.TempDir(), t.TempDir(), t.TempDir()
	m := stateRelocation{root: physicalPath(root), state: state}
	stage, err := os.MkdirTemp(state, m.stagingPrefix(stateStagePrefix))
	if err != nil {
		t.Fatal(err)
	}
	snapshot := filepath.Join(stage, "runner.json")
	mustWrite(t, snapshot, "private snapshot")

	assertRelocationError(t, other, state, "interrupted relocation for another DCMS root")
	assertStateContents(t, snapshot, "private snapshot")
}

func TestExternalWorkerStateRecoversBetweenFilesystems(t *testing.T) {
	for _, phase := range []string{"copy", "publication", "cleanup"} {
		t.Run(phase, func(t *testing.T) {
			root := t.TempDir()
			state, err := os.MkdirTemp("/dev/shm", "kiao-state-test-")
			if err != nil {
				t.Skipf("second filesystem is unavailable: %v", err)
			}
			t.Cleanup(func() { os.RemoveAll(state) })
			rootInfo, err := os.Stat(root)
			if err != nil {
				t.Fatal(err)
			}
			stateInfo, err := os.Stat(state)
			if err != nil {
				t.Fatal(err)
			}
			if rootInfo.Sys().(*syscall.Stat_t).Dev == stateInfo.Sys().(*syscall.Stat_t).Dev {
				t.Skip("source and state are on the same filesystem")
			}

			source := filepath.Join(root, ".kiao-config")
			mustWrite(t, filepath.Join(source, StateLockFile), "")
			mustWrite(t, filepath.Join(source, "registry.json"), "latest registry")
			mustWrite(t, filepath.Join(source, "logs", "history.jsonl"), "keep history")
			m := stateRelocation{root: physicalPath(root), state: state}
			stage, err := os.MkdirTemp(state, m.stagingPrefix(stateStagePrefix))
			if err != nil {
				t.Fatal(err)
			}
			if phase == "copy" {
				mustWrite(t, filepath.Join(stage, "registry.json"), "incomplete")
			} else {
				retired := filepath.Join(root, stateRetiredDir, filepath.Base(stage))
				if err := os.Mkdir(filepath.Dir(retired), 0o700); err != nil {
					t.Fatal(err)
				}
				if err := copyStateContents(source, stage); err != nil {
					t.Fatal(err)
				}
				if err := os.Rename(source, retired); err != nil {
					t.Fatal(err)
				}
				if err := os.Rename(filepath.Join(stage, "registry.json"), filepath.Join(state, "registry.json")); err != nil {
					t.Fatal(err)
				}
				if phase == "cleanup" {
					lock, err := lockStateDirectory(state)
					if err != nil {
						t.Fatal(err)
					}
					err = m.publish(stage, retired, lock)
					lock.Close()
					if err != nil {
						t.Fatal(err)
					}
					done := filepath.Join(state, stateDonePrefix+strings.TrimPrefix(filepath.Base(stage), stateStagePrefix))
					if err := os.Rename(stage, done); err != nil {
						t.Fatal(err)
					}
					if err := os.Remove(filepath.Join(retired, "registry.json")); err != nil {
						t.Fatal(err)
					}
				}
			}

			lock, err := LockWorkerState(root, state, RequireExternalState)
			if err != nil {
				t.Fatal(err)
			}
			defer lock.Close()
			assertStateContents(t, filepath.Join(state, "registry.json"), "latest registry")
			assertStateContents(t, filepath.Join(state, "logs", "history.jsonl"), "keep history")
			assertRelocationFinished(t, root, state)
		})
	}
}

func assertStateContents(t *testing.T, path, want string) {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil || string(data) != want {
		t.Fatalf("%q = %q, want %q (err %v)", path, data, want, err)
	}
}

func assertRelocationError(t *testing.T, root, state, message string) {
	t.Helper()
	lock, err := LockWorkerState(root, state, RequireExternalState)
	if err == nil {
		lock.Close()
		t.Fatal("state preparation succeeded")
	}
	for _, want := range []string{filepath.Join(root, ".kiao-config"), state, message} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q is missing %q", err, want)
		}
	}
}

func assertRelocationFinished(t *testing.T, root, state string) {
	t.Helper()
	for _, name := range []string{".kiao-config", stateRetiredDir} {
		if _, err := os.Lstat(filepath.Join(root, name)); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("old state %q remains in the DCMS root: %v", name, err)
		}
	}
	entries, err := os.ReadDir(state)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if isStateStage(entry.Name()) {
			t.Fatalf("staging directory remains in the state: %s", entry.Name())
		}
	}
}
