package claude

import (
	"context"
	"errors"
	"fmt"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	"math"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ClaudeUsageService reads Claude Code subscription rate-limit usage by issuing a 1-token probe
// to the Anthropic API and inspecting the anthropic-ratelimit-unified-* response headers. The
// OAuth token comes from the local Claude Code credentials file, which the Claude CLI owns and
// renews; see refresh.
type ClaudeUsageService struct {
	cfg             *runnerconfig.Config
	CredentialsPath string
	Http            *http.Client

	mu          sync.Mutex
	cached      *harnessapi.HarnessUsageDto
	cachedAt    time.Time
	cachedToken string

	refreshMu sync.Mutex
}

const anthropicURL = "https://api.anthropic.com/v1/messages"

const anthropicVersion = "2023-06-01"

const anthropicBeta = "claude-code-20250219"

// probeModel is a concrete model id, because the Messages API takes those and not the CLI's
// aliases. Use a concrete Haiku model available to Claude subscriptions.
const probeModel = "claude-haiku-4-5"

// refreshModel names the same tier to the CLI, which does accept the aliases. An alias is
// version-independent by design, so the renewal below survives a new model on its own; see
// claudeModels in claude_options.go. Keep it in step with kiao-claude-keepalive.sh.
const refreshModel = "haiku"

const usageHTTPTimeout = 15 * time.Second

const refreshTimeout = 60 * time.Second

// tokenLeeway treats a token that is about to expire as already expired.
const tokenLeeway = time.Minute

// errUnauthorized reports that the Anthropic API rejected the OAuth token, which is worth one
// refresh and retry.
var ErrUnauthorized = errors.New("Anthropic API rejected the OAuth token")

const usageSignInHelp = "Claude Code needs a valid subscription sign-in to read usage. Sign in to Claude Code, then refresh. For API-key billing, check usage with the provider."

// claudeRefreshArgs make the CLI perform the smallest possible real API call. The call itself is
// what renews the token; its answer is discarded. MCP servers, tools and session persistence are
// disabled to keep it fast and free of side effects.
var claudeRefreshArgs = []string{
	"--print", "hi",
	"--model", refreshModel,
	"--strict-mcp-config",
	"--mcp-config", `{"mcpServers":{}}`,
	"--disable-slash-commands",
	"--tools", "",
	"--no-session-persistence",
}

func newClaudeUsageService(cfg *runnerconfig.Config) *ClaudeUsageService {
	return &ClaudeUsageService{
		cfg:             cfg,
		CredentialsPath: cfg.ClaudeCredentialsPath,
		Http:            &http.Client{Timeout: usageHTTPTimeout},
	}
}

// getUsage returns cached usage when fresh, otherwise probes the Anthropic API. An error here
// surfaces as HTTP 503 to the caller.
func (svc *ClaudeUsageService) getUsage() (harnessapi.HarnessUsageDto, error) {
	token, err := svc.token()
	if err != nil {
		return harnessapi.HarnessUsageDto{}, err
	}

	svc.mu.Lock()
	if svc.cached != nil && svc.cachedToken == token && time.Since(svc.cachedAt) < harnessapi.UsageCacheTTL {
		dto := *svc.cached
		svc.mu.Unlock()
		return dto, nil
	}
	svc.mu.Unlock()

	dto, err := svc.Probe(token)
	if errors.Is(err, ErrUnauthorized) && svc.setupToken() == "" {
		// The token was not yet expired but the API rejected it anyway; renew it once and retry.
		if token, err = svc.refresh(token); err == nil {
			dto, err = svc.Probe(token)
		}
	}
	if err != nil {
		if errors.Is(err, ErrUnauthorized) {
			err = &harnessapi.UsageError{Message: usageSignInHelp, Cause: err}
		}
		return harnessapi.HarnessUsageDto{}, err
	}

	svc.mu.Lock()
	svc.cached = &dto
	svc.cachedAt = time.Now()
	svc.cachedToken = token
	svc.mu.Unlock()
	return dto, nil
}

// token returns an access token that is not expired, renewing the stored one if needed.
func (svc *ClaudeUsageService) token() (string, error) {
	if token := svc.setupToken(); token != "" {
		return token, nil
	}
	creds, err := readClaudeCredentials(svc.CredentialsPath)
	if errors.Is(err, os.ErrNotExist) || (err == nil && !creds.renewable(time.Now())) {
		return "", &harnessapi.UsageError{Message: usageSignInHelp, Cause: errors.New("Claude subscription session is missing or expired")}
	}
	if err != nil {
		return "", &harnessapi.UsageError{
			Message: "The worker could not read the saved Claude session. Sign in again. If it still fails, check the Credential Store and look up this request in the worker logs.",
			Cause:   fmt.Errorf("read Claude credentials at %s: %w", svc.CredentialsPath, err),
		}
	}
	if time.Now().Add(tokenLeeway).Before(creds.ExpiresAt) {
		return creds.AccessToken, nil
	}
	return svc.refresh("")
}

func (svc *ClaudeUsageService) setupToken() string {
	if token := svc.cfg.ClaudeSetupToken(); token != "" {
		return token
	}
	return os.Getenv("CLAUDE_CODE_OAUTH_TOKEN")
}

// refresh has the Claude CLI renew the OAuth token and returns the new one. The CLI owns the
// credentials file and refreshes it as a side effect of any real API call. The OAuth refresh
// endpoint itself is not a public API, so driving the CLI is the supported way to renew.
func (svc *ClaudeUsageService) refresh(rejected string) (string, error) {
	svc.refreshMu.Lock()
	defer svc.refreshMu.Unlock()

	// A concurrent caller may already have renewed it while we waited for the lock.
	if token, expiresAt, err := svc.ReadCredentials(); err == nil && token != rejected && time.Now().Add(tokenLeeway).Before(expiresAt) {
		return token, nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), refreshTimeout)
	defer cancel()
	out, runErr := exec.CommandContext(ctx, "claude", claudeRefreshArgs...).CombinedOutput()

	token, expiresAt, err := svc.ReadCredentials()
	// The CLI can save a new token before its model call fails, for example at a usage limit.
	if err == nil && token != rejected && time.Now().Before(expiresAt) {
		return token, nil
	}
	if runErr != nil {
		message := "Claude Code could not refresh its session. Check the worker's connection to Anthropic, then try again or sign in again from Usage."
		if claudeNeedsLogin(string(out)) {
			message = usageSignInHelp
		}
		return "", &harnessapi.UsageError{Message: message, Cause: fmt.Errorf("run Claude credential refresh: %w", runErr)}
	}
	return "", &harnessapi.UsageError{Message: usageSignInHelp, Cause: errors.New("Claude CLI did not renew the OAuth token")}
}

// probe issues the 1-token request whose response headers carry the usage windows.
func (svc *ClaudeUsageService) Probe(token string) (harnessapi.HarnessUsageDto, error) {
	body := fmt.Sprintf(`{"model":"%s","max_tokens":1,"messages":[{"role":"user","content":"."}]}`, probeModel)
	req, err := http.NewRequest(http.MethodPost, anthropicURL, strings.NewReader(body))
	if err != nil {
		return harnessapi.HarnessUsageDto{}, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("anthropic-version", anthropicVersion)
	req.Header.Set("anthropic-beta", anthropicBeta)
	req.Header.Set("Content-Type", "application/json")

	resp, err := svc.Http.Do(req)
	if err != nil {
		return harnessapi.HarnessUsageDto{}, &harnessapi.UsageError{
			Message: "The worker could not reach Anthropic. Check its internet connection or proxy, then refresh usage.",
			Cause:   fmt.Errorf("Anthropic API call failed: %w", err),
		}
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized {
		return harnessapi.HarnessUsageDto{}, ErrUnauthorized
	}
	// A spent window turns the probe away with a 429, and the refusal carries the same usage headers
	// a 2xx does — the CLI reads its own quota off them too. It is the one answer that says a window
	// is full, so it is read rather than reported as a failure, which left the quota unavailable at
	// exactly that moment. A 429 without them is a limit other than the account's, and stays an error.
	if resp.StatusCode == http.StatusTooManyRequests {
		dto, err := ParseUsageHeaders(resp.Header)
		if err != nil {
			return harnessapi.HarnessUsageDto{}, fmt.Errorf("Anthropic API status 429 without the usage headers: %w", err)
		}
		if len(dto.Windows) == 0 {
			return harnessapi.HarnessUsageDto{}, &harnessapi.UsageError{
				Message: "Anthropic rate-limited the usage request. Wait a few minutes, then refresh again.",
				Cause:   errors.New("Anthropic API status 429 without usage headers"),
			}
		}
		return dto, nil
	}
	if resp.StatusCode/100 != 2 {
		message := "Anthropic refused the usage request. Check usage in your Claude account. If the problem persists, look up this request in the worker logs."
		if resp.StatusCode >= 500 {
			message = "Anthropic could not return usage. Wait a few minutes, then refresh again."
		}
		return harnessapi.HarnessUsageDto{}, &harnessapi.UsageError{
			Message: message,
			Cause:   fmt.Errorf("Anthropic API status %d", resp.StatusCode),
		}
	}
	return ParseUsageHeaders(resp.Header)
}

func ParseUsageHeaders(h http.Header) (harnessapi.HarnessUsageDto, error) {
	dto := harnessapi.HarnessUsageDto{Windows: []harnessapi.HarnessWindow{}}
	var unreadable []error
	for _, window := range []struct {
		period  string
		minutes int
	}{{"5h", harnessapi.FiveHourWindowMinutes}, {"7d", harnessapi.WeeklyWindowMinutes}} {
		prefix := "anthropic-ratelimit-unified-" + window.period
		if h.Get(prefix+"-utilization") == "" && h.Get(prefix+"-reset") == "" {
			continue
		}
		usage, err := UsageWindow(h, window.period, window.minutes)
		if err != nil {
			unreadable = append(unreadable, err)
			continue
		}
		dto.Windows = append(dto.Windows, usage)
	}
	if len(dto.Windows) == 0 && len(unreadable) > 0 {
		return dto, &harnessapi.UsageError{
			Message: "The worker could not read the limits sent by Anthropic. Check usage in your Claude account. Use the request ID to find the details in the worker logs.",
			Cause:   errors.Join(unreadable...),
		}
	}
	return dto, nil
}

// usageWindow reads one window off the headers. The length is this file's rather than the header's:
// the header names the period in its own key (`5h`, `7d`) and never says it again in a form worth
// parsing, so the two travel together here.
func UsageWindow(h http.Header, period string, windowMinutes int) (harnessapi.HarnessWindow, error) {
	utilHeader := "anthropic-ratelimit-unified-" + period + "-utilization"
	resetHeader := "anthropic-ratelimit-unified-" + period + "-reset"

	utilStr := h.Get(utilHeader)
	if utilStr == "" {
		return harnessapi.HarnessWindow{}, fmt.Errorf("missing header %s", utilHeader)
	}
	util, err := strconv.ParseFloat(utilStr, 64)
	if err != nil || math.IsNaN(util) || math.IsInf(util, 0) || util < 0 {
		return harnessapi.HarnessWindow{}, fmt.Errorf("invalid header %s", utilHeader)
	}

	resetStr := h.Get(resetHeader)
	if resetStr == "" {
		return harnessapi.HarnessWindow{}, fmt.Errorf("missing header %s", resetHeader)
	}
	reset, err := strconv.ParseInt(resetStr, 10, 64)
	if err != nil || reset <= 0 {
		return harnessapi.HarnessWindow{}, fmt.Errorf("invalid header %s", resetHeader)
	}

	return harnessapi.HarnessWindow{
		WindowMinutes:       windowMinutes,
		PercentUsed:         int(math.Round(util * 100)),
		ResetAtEpochSeconds: reset,
	}, nil
}

// readCredentials returns the stored access token and its expiry. A missing or unparsable
// expiresAt yields the zero time, which every caller treats as expired.
func (svc *ClaudeUsageService) ReadCredentials() (string, time.Time, error) {
	creds, err := readClaudeCredentials(svc.CredentialsPath)
	if err != nil {
		return "", time.Time{}, err
	}
	if creds.AccessToken == "" {
		// The CLI blanks the tokens in place when a session can no longer be refreshed, so the
		// file still exists but is empty; say so rather than let it read as a missing file.
		return "", time.Time{}, fmt.Errorf("credentials hold no access token: Claude Code is logged out on this host")
	}
	return creds.AccessToken, creds.ExpiresAt, nil
}

// TestCredential bypasses the usage cache so a rotation always exercises the current credential.
func (a *ClaudeHarness) TestCredential(ctx context.Context) error {
	token, err := a.usage.token()
	if err != nil {
		return err
	}
	_, err = a.usage.Probe(token)
	return err
}
