package claude

import (
	"fmt"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/harnesses/faults"
	"strings"
	"time"
)

func claudeNeedsLogin(text string) bool {
	text = strings.ToLower(text)
	return strings.Contains(text, "not logged in") || strings.Contains(text, "please run /login") ||
		strings.Contains(text, "authentication_failed") || strings.Contains(text, "authentication_error") ||
		strings.Contains(text, "api error: 401") || strings.Contains(text, "invalid api key")
}

func claudeSignInFailure() harnessapi.HarnessEvent {
	return harnessapi.HarnessEvent{
		Kind:         harnessapi.EventFailure,
		AuthRequired: true,
		Message:      "Claude Code could not authenticate. Sign in from Usage, then send your message again.",
	}
}

const claudeTraceHelp = "If the problem persists, use Conversation details to find the turn trace."

// CLI output can contain settings or credentials. Recognize known problems and keep the
// raw output in the private turn trace.
func claudeDiagnostic(text string) harnessapi.HarnessEvent {
	if claudeNeedsLogin(text) {
		return claudeSignInFailure()
	}
	fault := faults.FailureFault(text, "Claude Code")
	if fault != nil && fault.Limit {
		message := "Claude Code’s usage limit was reached. Check Usage and try again after the limit resets."
		if !fault.ResetAt.IsZero() {
			message = fmt.Sprintf("Claude Code’s usage limit was reached. Try again at %s.", fault.ResetAt.UTC().Format(time.RFC3339))
		}
		return harnessapi.HarnessEvent{Kind: harnessapi.EventFailure, Message: message}
	}
	lower := strings.ToLower(text)
	var message string
	switch {
	case strings.Contains(lower, "unknown option"), strings.Contains(lower, "invalid value for --"), strings.Contains(lower, "unknown argument"):
		message = "Claude Code rejected a startup option. Check for a Claude Code CLI update in Extensions and Components, then retry."
	case strings.Contains(lower, "permission denied"), strings.Contains(lower, "eacces"), strings.Contains(lower, "read-only file system"):
		message = "Claude Code could not access a file. Check the worker’s access to the conversation folder and its Claude configuration directory, then retry."
	case strings.Contains(lower, "unable to connect"), strings.Contains(lower, "econnrefused"), strings.Contains(lower, "etimedout"), strings.Contains(lower, "enotfound"):
		message = "Claude Code could not connect. Check the worker’s internet connection or proxy, then retry."
	case strings.Contains(lower, "credit balance"), strings.Contains(lower, "spend limit"), strings.Contains(lower, "out of usage credits"):
		message = "The Claude account has reached its credit or spend limit. Check the account’s billing settings, then retry."
	case strings.Contains(lower, "overloaded"), strings.Contains(lower, "api error: 529"):
		message = "Claude Code’s model is overloaded. Wait a few minutes, then try again."
	case strings.Contains(lower, "unknown model"), strings.Contains(lower, "model not found"):
		message = "Claude Code could not run the selected model. Choose another model and try again."
	case strings.Contains(lower, "content was flagged"), strings.Contains(lower, "safety policy"), strings.Contains(lower, "content_filter"):
		message = "Claude Code’s safety policy declined the request. Review the prompt and Anthropic’s usage policies before trying again."
	case fault != nil && fault.Retry:
		message = "The turn stopped because " + fault.Summary + ". Wait a few minutes, then retry."
	}
	if message == "" {
		return harnessapi.HarnessEvent{}
	}
	return harnessapi.HarnessEvent{Kind: harnessapi.EventFailure, Message: message}
}
