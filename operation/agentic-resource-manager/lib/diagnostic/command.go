// Package diagnostic renders command and filesystem failures for the resource manager.
package diagnostic

import (
	"errors"
	"fmt"
	"os/exec"
	"regexp"
	"strings"
	"unicode"
)

var (
	ansi      = regexp.MustCompile(`\x1b\[[0-?]*[ -/]*[@-~]`)
	errorLine = regexp.MustCompile(`(?i)^(?:fatal:|error:|\[x\]|last error:|[A-Za-z]+Error:)\s*(.*)$`)
	url       = regexp.MustCompile(`(?i)(?:[a-z][a-z0-9+.-]*://|git@)\S+`)
	sensitive = regexp.MustCompile(`(?i)authorization|credential|bearer|basic\s|passw(?:or)?d|passphrase|secret|token|api[_-]?key|extraheader|private.key|\.ssh/|\b[a-z_][a-z0-9_]*=|gh[pousr]_|github_pat_|glpat-|sk-[a-z0-9]`)
)

func Clean(output string) string { return ansi.ReplaceAllString(output, "") }

// Never relay command invocations, remote messages, headers, credentials or URLs.
// Prefer Git's terminal reason to APM's outer transaction summary.
func Detail(output string) string {
	var detail string
	for line := range strings.SplitSeq(Clean(output), "\n") {
		match := errorLine.FindStringSubmatch(strings.TrimSpace(line))
		if match == nil {
			continue
		}
		line = Excerpt(match[1])
		if line == "" {
			continue
		}
		detail = line
		if strings.HasPrefix(strings.TrimSpace(match[0]), "fatal:") {
			break
		}
	}
	return detail
}

// Excerpt limits a single, already identified error message from Git or APM.
func Excerpt(line string) string {
	line = strings.TrimSpace(line)
	lower := strings.ToLower(line)
	if line == "" || strings.ContainsAny(line, "`") || strings.Contains(lower, " failed after ") ||
		strings.Contains(lower, "installation failed with ") || strings.HasSuffix(lower, "failed:") ||
		strings.Contains(lower, "cmd(") || strings.Contains(lower, "cmdline:") || strings.HasPrefix(lower, "cloning into") ||
		strings.HasPrefix(lower, "remote:") || sensitive.MatchString(line) || strings.IndexFunc(line, unicode.IsControl) >= 0 {
		return ""
	}
	line = url.ReplaceAllString(line, "[repository URL]")
	if runes := []rune(line); len(runes) > 240 {
		return string(runes[:240]) + "…"
	}
	return line
}

func Failure(step string, err error, output string) string {
	status := step + " failed."
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		if code := exit.ExitCode(); code >= 0 {
			status = fmt.Sprintf("%s exited with status %d.", step, code)
		}
	}
	if detail := Detail(output); detail != "" {
		return status + " " + detail
	}
	return status + " The command supplied no further displayable cause."
}
