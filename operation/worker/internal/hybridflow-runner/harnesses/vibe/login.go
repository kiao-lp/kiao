package vibe

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	api "kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/harnesses/login"
)

// oidcPageTimeout bounds how long the app server may take to produce the sign-in page and
// code after the OIDC attempt started.
const oidcPageTimeout = 30 * time.Second

// oidcPollInterval is the pause between two polls of the same attempt.
const oidcPollInterval = time.Second

// oidcSessionTTL kills a sign-in nobody finished; the issuer expires the attempt on its own
// side regardless, and this stops an abandoned app server from parking forever.
const oidcSessionTTL = 10 * time.Minute

// authStatusTimeout bounds the whole status exchange, handshake included.
const authStatusTimeout = 20 * time.Second

var errSignInFailed = errors.New("Mistral Vibe sign-in failed. Start again and approve the new code in your browser.")

// LoginService drives the host's browser sign-in through `vibe-app-server`'s session-less
// `setup/oidc-*` RPCs, so the worker's Vibe home can be signed in from Dashboard instead of
// from a shell on the machine. The device flow (RFC 8628) is requested explicitly: the worker
// is headless, and the browser flow's loopback callback would never be reached.
//
// At most one sign-in is in flight: the OIDC attempt belongs to the parked app-server
// connection, so one process is held from start to completion (or cancel), and starting
// another replaces it — the attempt of an abandoned flow is useless anyway.
type LoginService struct {
	Enabled bool
	cfg     *runnerconfig.Config

	mu      sync.Mutex
	session *oidcSession
}

// oidcSession is one parked app server with one OIDC attempt in flight.
type oidcSession struct {
	server    *appServer
	attemptID string
	cancel    context.CancelFunc
}

type oidcStartResult struct {
	AttemptID string `json:"attemptId"`
	Flow      string `json:"flow"`
}

type oidcPollResult struct {
	Status                  string `json:"status"` // waiting, exchanging, completed, failed
	AuthorizationURL        string `json:"authorizationUrl"`
	VerificationURI         string `json:"verificationUri"`
	VerificationURIComplete string `json:"verificationUriComplete"`
	UserCode                string `json:"userCode"`
}

// start begins a device sign-in and returns the page to open and the code to confirm. The
// first polls carry the page; later ones report the approval wait.
func (s *LoginService) start() (string, string, error) {
	s.mu.Lock()
	s.cancelCurrentLocked()
	ctx, cancel := context.WithTimeout(context.Background(), oidcSessionTTL)
	server, err := startAppServer(ctx, s.cfg)
	if err != nil {
		cancel()
		s.mu.Unlock()
		return "", "", err
	}
	var started oidcStartResult
	err = server.call("setup/oidc-start", map[string]any{"flow": "device"}, &started)
	if err != nil {
		server.close()
		cancel()
		s.mu.Unlock()
		return "", "", err
	}
	if started.AttemptID == "" {
		server.close()
		cancel()
		s.mu.Unlock()
		return "", "", errors.New("Mistral Vibe did not start a sign-in attempt. Check that browser sign-in is enabled on this worker.")
	}
	session := &oidcSession{server: server, attemptID: started.AttemptID, cancel: cancel}
	s.session = session
	s.mu.Unlock()

	// The page and code arrive on the attempt, not on start: poll until both are there.
	deadline := time.Now().Add(oidcPageTimeout)
	for {
		poll, err := s.poll(session)
		if err != nil {
			s.discard(session)
			return "", "", err
		}
		if poll.Status == "failed" {
			s.discard(session)
			return "", "", errSignInFailed
		}
		url := orDefault(poll.VerificationURIComplete, orDefault(poll.VerificationURI, poll.AuthorizationURL))
		if url != "" && poll.UserCode != "" {
			return url, poll.UserCode, nil
		}
		if time.Now().After(deadline) {
			s.discard(session)
			return "", "", fmt.Errorf("Mistral Vibe printed no sign-in page within %s", oidcPageTimeout)
		}
		select {
		case <-time.After(oidcPollInterval):
		case <-ctx.Done():
			s.discard(session)
			return "", "", errors.New("Mistral Vibe sign-in timed out.")
		}
	}
}

// statusPoll reports the approval wait: pending while the attempt runs, and once it is
// finished whether the sign-in landed. Reading a finished wait consumes it, so a later Start
// cannot inherit the result.
func (s *LoginService) statusPoll() (pending, ok bool, message string, err error) {
	s.mu.Lock()
	session := s.session
	s.mu.Unlock()
	if session == nil {
		return false, false, "", login.ErrNoLoginInFlight
	}
	poll, err := s.poll(session)
	if err != nil {
		s.discard(session)
		return false, false, "", err
	}
	switch poll.Status {
	case "completed":
		s.discard(session)
		return false, true, "Signed in.", nil
	case "failed":
		s.discard(session)
		return false, false, errSignInFailed.Error(), nil
	default:
		return true, false, "", nil
	}
}

func (s *LoginService) poll(session *oidcSession) (oidcPollResult, error) {
	var poll oidcPollResult
	err := session.server.call("setup/oidc-poll", map[string]any{"attemptId": session.attemptID}, &poll)
	return poll, err
}

// cancel stops the sign-in in flight, reporting whether there was one.
func (s *LoginService) cancel() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.cancelCurrentLocked()
}

func (s *LoginService) cancelCurrentLocked() bool {
	session := s.session
	s.session = nil
	if session == nil {
		return false
	}
	// Best effort: the attempt may already have completed, and the process dies either way.
	_ = session.server.call("setup/oidc-cancel", map[string]any{"attemptId": session.attemptID}, nil)
	session.cancel()
	session.server.close()
	return true
}

// shutdown kills a parked sign-in, so none survives the service (systemd SIGTERM).
func (s *LoginService) shutdown() {
	if s.cancel() {
		api.LogHarnessLogin.Info("Mistral Vibe sign-in cancelled by shutdown")
	}
}

// discard releases a session exactly once it is no longer the current one.
func (s *LoginService) discard(session *oidcSession) {
	s.mu.Lock()
	if s.session == session {
		s.session = nil
	}
	s.mu.Unlock()
	session.cancel()
	session.server.close()
}

// Only the browser session is usable for a worker turn.
func (s *LoginService) authStatus() (api.HarnessAuthStatusDto, error) {
	dto := api.HarnessAuthStatusDto{LoginEnabled: s.Enabled}
	ctx, cancel := context.WithTimeout(context.Background(), authStatusTimeout)
	defer cancel()
	if err := renewSession(ctx, s.cfg); err != nil {
		if errors.Is(err, errAuth) {
			return dto, nil
		}
		return dto, err
	}
	server, err := startAppServer(ctx, s.cfg)
	if err != nil {
		return dto, err
	}
	defer server.close()
	var status struct {
		ActiveCredentialSource string `json:"activeCredentialSource"`
	}
	if err := server.call("setup/status", map[string]any{}, &status); err != nil {
		return dto, err
	}
	if status.ActiveCredentialSource == "cli_oidc" {
		dto.AuthMethod = status.ActiveCredentialSource
		dto.LoggedIn = true
	}
	return dto, nil
}

func orDefault(value, fallback string) string {
	if value != "" {
		return value
	}
	return fallback
}

// AuthStatus reads the host's sign-in state without starting a model turn.
func (h *Harness) AuthStatus() (api.HarnessAuthStatusDto, error) { return h.login.authStatus() }

// DeviceLoginEnabled is the deployment's say on the browser sign-in from the usage panel.
func (h *Harness) DeviceLoginEnabled() bool { return h.login.Enabled }

// DeviceLoginStart begins the device flow and returns the page to open and the code to confirm.
func (h *Harness) DeviceLoginStart() (string, string, error) { return h.login.start() }

// DeviceLoginStatus reports the approval wait, consuming it once it is finished.
func (h *Harness) DeviceLoginStatus() (bool, bool, string, error) { return h.login.statusPoll() }

// DeviceLoginCancel stops the sign-in in progress, reporting whether there was one.
func (h *Harness) DeviceLoginCancel() bool { return h.login.cancel() }

// A standalone setup cannot update the worker's private session.
func (h *Harness) DeviceLoginHostCommand() string { return "" }

// DeviceLoginShutdown kills a parked sign-in, so none survives the service.
func (h *Harness) DeviceLoginShutdown() { h.login.shutdown() }
