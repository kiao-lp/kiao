package vibe

import (
	"context"
	"errors"
	"math"
	"sync"
	"time"

	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	api "kiao/worker/internal/hybridflow-runner/harnesses"
)

// usageTimeout bounds the whole exchange: handshake, one throwaway session and the account
// read, backend fetches included.
const usageTimeout = 45 * time.Second

// UsageService caches the account's allowance read for api.UsageCacheTTL; the chain runner
// polls Usage and must not pay a probe per poll.
type UsageService struct {
	cfg      *runnerconfig.Config
	mu       sync.Mutex
	cached   *api.HarnessUsageDto
	cachedAt time.Time
	revision uint64
}

// A sign-in, refresh or clear changes the account revision. Never serve a
// previous account's allowance after that change.
func (s *UsageService) read(refresh bool) (api.HarnessUsageDto, error) {
	if s.cfg == nil || s.cfg.Credentials == nil {
		return api.HarnessUsageDto{}, errAuth
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	before, err := savedSession(s.cfg)
	if err != nil {
		return api.HarnessUsageDto{}, err
	}
	if !refresh && s.cached != nil && s.revision == before.revision && time.Since(s.cachedAt) < api.UsageCacheTTL {
		return *s.cached, nil
	}
	dto, err := s.probe(context.Background())
	if err != nil {
		return api.HarnessUsageDto{}, err
	}
	after, err := savedSession(s.cfg)
	if err != nil || !before.matches(after) {
		return api.HarnessUsageDto{}, errors.New("The Mistral Vibe session changed. Refresh Usage to try again.")
	}
	s.cached, s.cachedAt, s.revision = &dto, time.Now(), after.revision
	return dto, nil
}

func (s *UsageService) probe(ctx context.Context) (api.HarnessUsageDto, error) {
	ctx, cancel := context.WithTimeout(ctx, usageTimeout)
	defer cancel()
	return readAccount(ctx, s.cfg, false)
}

func (server *appServer) account() (api.HarnessUsageDto, error) {
	// An ephemeral session is the cheapest host the account read hangs off: it never runs a
	// turn, emits no new-session telemetry and is discarded instead of persisted.
	var started struct {
		State struct {
			Session struct {
				ID string `json:"id"`
			} `json:"session"`
		} `json:"state"`
	}
	if err := server.call("session/start", map[string]any{"kind": "ephemeral"}, &started); err != nil {
		return api.HarnessUsageDto{}, err
	}
	if started.State.Session.ID == "" {
		return api.HarnessUsageDto{}, errors.New("Mistral Vibe did not open a session to read the account from.")
	}
	var account struct {
		Account struct {
			Status string `json:"status"` // ready, missing_key, unauthorized, unavailable
			Budget *struct {
				UsagePercentage float64 `json:"usagePercentage"`
				ResetAt         string  `json:"resetAt"`
			} `json:"budget"`
		} `json:"account"`
	}
	if err := server.call("account/read", map[string]any{"sessionId": started.State.Session.ID}, &account); err != nil {
		return api.HarnessUsageDto{}, err
	}
	switch account.Account.Status {
	case "missing_key", "unauthorized":
		return api.HarnessUsageDto{}, errAuth
	case "ready":
	default:
		return api.HarnessUsageDto{}, errors.New("Mistral Vibe could not read the account. Refresh Usage to try again.")
	}
	if account.Account.Budget == nil {
		return api.HarnessUsageDto{}, nil
	}
	dto := api.HarnessUsageDto{Windows: []api.HarnessWindow{{
		// The allowance's length is not reported; zero keeps the panel's "Limit" label.
		WindowMinutes:       0,
		PercentUsed:         int(math.Max(0, math.Round(account.Account.Budget.UsagePercentage))),
		ResetAtEpochSeconds: parseResetAt(account.Account.Budget.ResetAt),
	}}}
	return dto, nil
}

// parseResetAt reads the billing API's RFC 3339 timestamp; an absent or unreadable one is
// zero, which the panel shows as "Reset time unavailable" rather than inventing.
func parseResetAt(value string) int64 {
	if value == "" {
		return 0
	}
	if t, err := time.Parse(time.RFC3339, value); err == nil {
		return t.Unix()
	}
	return 0
}

// Usage is the cached account allowance the chain runner polls.
func (h *Harness) Usage() (api.HarnessUsageDto, error) { return h.usage.read(false) }

// RefreshUsage answers the usage panel's Refresh with a fresh read.
func (h *Harness) RefreshUsage() (api.HarnessUsageDto, error) { return h.usage.read(true) }

// TestCredential checks the current browser session without consulting the quota cache.
func (h *Harness) TestCredential(ctx context.Context) error {
	_, err := h.usage.probe(ctx)
	return err
}
