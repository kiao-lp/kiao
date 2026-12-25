package vibe

import (
	"os"
	"path/filepath"

	"kiao/worker/internal/core/credentials"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	turntrace "kiao/worker/internal/hybridflow-runner/conversations/trace"
	api "kiao/worker/internal/hybridflow-runner/harnesses"
)

// Vibe opens the token file with O_NOFOLLOW and replaces it on refresh.
// A turn needs a regular file in its own private home and a conditional
// write back so a late refresh cannot undo a clear or a newer sign-in.
type turnHome struct {
	dir    string
	store  *credentials.Store
	before credentials.Values
}

func newTurnHome(cfg *runnerconfig.Config, trace *turntrace.TurnTrace) (*turnHome, error) {
	home := &turnHome{}
	var parent string
	if cfg.Native != nil {
		if err := cfg.Native.EnsureHome(runnerconfig.VibeCredential); err != nil {
			return nil, err
		}
		parent = cfg.Native.Directory()
		home.store = cfg.Credentials
	}
	dir, err := os.MkdirTemp(parent, "kiao-vibe-turn-")
	if err != nil {
		return nil, err
	}
	home.dir = dir
	if err := home.prepare(trace); err != nil {
		os.RemoveAll(dir)
		return nil, err
	}
	return home, nil
}

func (h *turnHome) prepare(trace *turntrace.TurnTrace) error {
	if err := runnerconfig.WriteVibeMechanism(h.dir); err != nil {
		return err
	}
	if h.store == nil {
		return nil // An isolated helper has no access to host credentials.
	}
	snapshot, err := h.store.Snapshot()
	if err != nil {
		return err
	}
	v := snapshot.Values(runnerconfig.VibeCredential)
	tokens, ok := runnerconfig.ParseVibeSession(v.Secret)
	if !ok {
		return nil
	}
	h.before = v
	trace.Redact(tokens.Access)
	trace.Redact(tokens.Refresh)
	trace.Redact(tokens.ID)
	return os.WriteFile(filepath.Join(h.dir, runnerconfig.VibeTokensFile), []byte(v.Secret), 0600)
}

func (h *turnHome) close() {
	defer os.RemoveAll(h.dir)
	if h.before.Secret == "" {
		return
	}
	path := filepath.Join(h.dir, runnerconfig.VibeTokensFile)
	if info, err := os.Lstat(path); err != nil || !info.Mode().IsRegular() || info.Size() > 256<<10 {
		return
	}
	data, err := os.ReadFile(path)
	if err != nil || string(data) == h.before.Secret {
		return
	}
	next := credentials.Values{Secret: string(data)}
	if !runnerconfig.HasVibeSession(next.Secret) || h.store.ReplaceIfCurrent(runnerconfig.VibeCredential, h.before, next) != nil {
		api.LogHarnessLogin.Warn("could not persist a renewed Mistral Vibe session")
	}
}
