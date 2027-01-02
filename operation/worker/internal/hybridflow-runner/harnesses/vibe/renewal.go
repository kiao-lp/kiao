package vibe

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"time"

	"kiao/worker/internal/core/filesystem"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	api "kiao/worker/internal/hybridflow-runner/harnesses"
)

// Vibe 3.2.3 uses a 30-second margin for both tokens. The ID token is
// required for model calls even when the access token can still be used.
func renewalDue(tokens runnerconfig.VibeTokens, now time.Time) bool {
	cutoff := float64(now.Add(30*time.Second).UnixMilli()) / 1000
	return tokens.Expires <= cutoff || tokens.IDExpires <= cutoff
}

func renewSession(ctx context.Context, cfg *runnerconfig.Config) error {
	if cfg == nil || cfg.Native == nil {
		return nil
	}
	saved, err := savedSession(cfg)
	if err != nil {
		return err
	}
	tokens, ok := runnerconfig.ParseVibeSession(saved.secret)
	if !ok || !renewalDue(tokens, time.Now()) {
		return nil
	}
	if tokens.Refresh == "" {
		return errAuth
	}
	_, err = readAccount(ctx, cfg, true)
	return err
}

// Vibe serializes refreshes only within one VIBE_HOME. Workers sharing a
// vault have separate homes. Keep the account lock independent of the vault
// transaction so clearing a credential never waits for the network.
func lockRenewal(ctx context.Context, directory string) (func(), error) {
	path := filepath.Join(directory, "vibe-refresh.lock")
	for {
		release, locked, err := filesystem.AcquireLock(path)
		if err != nil || locked {
			return release, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(50 * time.Millisecond):
		}
	}
}

// An ephemeral account read asks Vibe to obtain a usable ID token without
// opening a browser or sending a model prompt. Only usage needs the budget.
func readAccount(ctx context.Context, cfg *runnerconfig.Config, onlyIfDue bool) (api.HarnessUsageDto, error) {
	var empty api.HarnessUsageDto
	if cfg == nil || cfg.Native == nil || cfg.Credentials == nil {
		return empty, errAuth
	}
	release, err := lockRenewal(ctx, cfg.Credentials.Directory())
	if err != nil {
		return empty, errors.New("Mistral Vibe could not start a session refresh. Try again.")
	}
	defer release()
	home, err := copySession(cfg, nil)
	if err != nil {
		return empty, err
	}
	defer os.RemoveAll(home.dir)
	// The worker that held the lock may already have renewed this session.
	tokens, ok := runnerconfig.ParseVibeSession(home.before.Secret)
	if !ok {
		return empty, errAuth
	}
	if onlyIfDue && !renewalDue(tokens, time.Now()) {
		return empty, nil
	}
	server, err := launchAppServer(ctx, home.dir)
	if err != nil {
		return empty, err
	}
	usage, readErr := server.account()
	server.close()
	// A quota failure can follow a successful token exchange. Save the
	// replacement even then, before releasing the next waiting caller.
	if err := home.save(); err != nil {
		return empty, err
	}
	if onlyIfDue && !errors.Is(readErr, errAuth) {
		current, ok := runnerconfig.ParseVibeSession(home.before.Secret)
		if ok && !renewalDue(current, time.Now()) {
			return empty, nil
		}
		if readErr == nil {
			return empty, errors.New("Mistral Vibe did not renew its session. Check the connection in Credential Store.")
		}
	}
	return usage, readErr
}
