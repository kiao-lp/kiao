package vibe

import (
	"context"
	"errors"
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

// A cache stores only the revision. Keep the secret for the duration of the
// read so we can distinguish a rotation from a switch to another account.
type sessionVersion struct {
	secret   string
	revision uint64
}

func savedSession(cfg *runnerconfig.Config) (sessionVersion, error) {
	if cfg.Credentials == nil {
		return sessionVersion{}, nil
	}
	snapshot, err := cfg.Credentials.Snapshot()
	if err != nil {
		return sessionVersion{}, err
	}
	value, revision := snapshot.VersionedValues(runnerconfig.VibeCredential)
	return sessionVersion{value.Secret, revision}, nil
}

func (before sessionVersion) matches(after sessionVersion) bool {
	return before.revision == after.revision || runnerconfig.SameVibeSession(before.secret, after.secret)
}

func newTurnHome(cfg *runnerconfig.Config, trace *turntrace.TurnTrace) (*turnHome, error) {
	if cfg.Native != nil {
		ctx, cancel := context.WithTimeout(context.Background(), authStatusTimeout)
		defer cancel()
		if err := renewSession(ctx, cfg); err != nil {
			return nil, err
		}
	}
	return copySession(cfg, trace)
}

func copySession(cfg *runnerconfig.Config, trace *turntrace.TurnTrace) (*turnHome, error) {
	home, err := emptyHome(cfg)
	if err != nil || home.store == nil {
		return home, err
	}
	if err := home.prepare(trace); err != nil {
		os.RemoveAll(home.dir)
		return nil, err
	}
	return home, nil
}

func emptyHome(cfg *runnerconfig.Config) (*turnHome, error) {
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
	if err := runnerconfig.WriteVibeMechanism(dir); err != nil {
		os.RemoveAll(dir)
		return nil, err
	}
	return home, nil
}

func (h *turnHome) prepare(trace *turntrace.TurnTrace) error {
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
	if err := h.save(); err != nil {
		api.LogHarnessLogin.Warn("could not persist a renewed Mistral Vibe session")
	}
}

func (h *turnHome) save() error {
	if h.before.Secret == "" {
		return nil
	}
	path := filepath.Join(h.dir, runnerconfig.VibeTokensFile)
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() > 256<<10 {
		return errors.New("Mistral Vibe did not produce a regular session file.")
	}
	data, err := os.ReadFile(path)
	if err != nil || string(data) == h.before.Secret {
		return err
	}
	next := credentials.Values{Secret: string(data)}
	if !runnerconfig.HasVibeSession(next.Secret) || h.store.ReplaceIfCurrent(runnerconfig.VibeCredential, h.before, next) != nil {
		return errors.New("Mistral Vibe could not save the renewed session in Credential Store.")
	}
	h.before = next
	return nil
}
