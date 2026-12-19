package codex

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"kiao/worker/internal/core/filesystem"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
)

const rolloutIndexTimeout = 5 * time.Second

var errCodexJournalUnavailable = errors.New("Codex could not reopen the saved journal")

type codexRolloutIndex struct {
	turn               *exec.Cmd
	native             *runnerconfig.NativeCredentials
	marker, home       string
	sqliteHomeOverride string
}

func newCodexRolloutIndex(turn *exec.Cmd, native *runnerconfig.NativeCredentials, conversationDir string, ignoreUserConfig bool) *codexRolloutIndex {
	home := os.Getenv("CODEX_HOME")
	index := &codexRolloutIndex{turn: turn, native: native, marker: filepath.Join(conversationDir, "codex-rollout-pending"), home: home}
	if ignoreUserConfig {
		// app-server loads the user config. Select the same index as exec with --ignore-user-config.
		index.sqliteHomeOverride = os.Getenv("CODEX_SQLITE_HOME")
		if index.sqliteHomeOverride == "" {
			index.sqliteHomeOverride = home
		}
	}
	return index
}

func (r *codexRolloutIndex) remember(id string) error {
	return filesystem.WriteFileAtomic(r.marker, []byte(id+"\n"+r.home), 0600)
}

func (r *codexRolloutIndex) pendingHome(id string) string {
	if id == "" {
		return ""
	}
	data, err := os.ReadFile(r.marker)
	saved, home, _ := strings.Cut(string(data), "\n")
	if err != nil || saved != id {
		return ""
	}
	return home
}

func (d *CodexDriver) logRolloutError(err error) {
	harnessapi.LogClaudeWS.Warn("could not retain the Codex session path",
		"conversation", d.run.Conversation, "turn", d.run.Turn, "error", err)
}

func (d *CodexDriver) persistRolloutPath(id, recordedHome string) error {
	if err := d.rollout.persist(id, recordedHome); err != nil {
		return err
	}
	if err := os.Remove(d.rollout.marker); err != nil && !errors.Is(err, os.ErrNotExist) {
		d.logRolloutError(err)
	}
	return nil
}

// Codex exec indexes the first rollout through the temporary credentials home.
// Reopening it without a turn makes Codex save its resolved path in its own index.
func (r *codexRolloutIndex) persist(id, recordedHome string) error {
	ctx, cancel := context.WithTimeout(context.Background(), rolloutIndexTimeout)
	defer cancel()
	err := r.resume(ctx, id)
	if err != nil && recordedHome != r.home && strings.Contains(err.Error(), "no rollout found for thread id "+id) {
		// A restart can remove the alias before the first turn has settled.
		if err := r.native.WithCodexSessionAlias(recordedHome, func() error { return r.resume(ctx, id) }); err != nil {
			return fmt.Errorf("%w: %w", errCodexJournalUnavailable, err)
		}
		return nil
	}
	return err
}

func (r *codexRolloutIndex) resume(ctx context.Context, id string) error {
	args := []string{"app-server", "-c", `mcp_servers={}`, "-c", `features.hooks=false`, "-c", `features.plugins=false`}
	if r.sqliteHomeOverride != "" {
		args = append(args, "-c", "sqlite_home="+tomlString(r.sqliteHomeOverride))
	}
	cmd := exec.CommandContext(ctx, r.turn.Path, credentialArgs(args...)...)
	cmd.Dir, cmd.Env = r.turn.Dir, r.turn.Env
	params := struct {
		ThreadID     string `json:"threadId"`
		ExcludeTurns bool   `json:"excludeTurns"`
	}{ThreadID: id, ExcludeTurns: true}
	_, err := callCodexAppServer(cmd, "thread/resume", params)
	return err
}
