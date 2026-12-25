package gitcli

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"strings"
	"time"

	"kiao/agentic-resource-manager/core/entities"
	"kiao/agentic-resource-manager/lib/diagnostic"
)

type Controller struct{}

func (Controller) Run(ctx context.Context, directory string, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = directory
	cmd.WaitDelay = time.Second
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "LC_ALL=C")
	output, err := cmd.CombinedOutput()
	if err != nil {
		return nil, &entities.OperationError{Message: gitFailure(ctx, gitAction(args), string(output), err), Cause: err}
	}
	return output, nil
}

func gitAction(args []string) string {
	for len(args) >= 2 && args[0] == "-c" {
		args = args[2:]
	}
	if len(args) == 0 {
		return "command"
	}
	return args[0]
}

func gitFailure(ctx context.Context, action, output string, err error) string {
	step := "Git " + action
	lowerOutput := strings.ToLower(output)
	switch {
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		return step + " timed out. Try again."
	case errors.Is(err, exec.ErrNotFound):
		return "Git is unavailable. Install Git on the resource manager's machine."
	case strings.Contains(lowerOutput, "authentication failed"), strings.Contains(lowerOutput, "permission denied (publickey"),
		strings.Contains(lowerOutput, "could not read username"), strings.Contains(lowerOutput, "could not read password"),
		strings.Contains(lowerOutput, "access denied"), strings.Contains(lowerOutput, "write access to repository not granted"),
		strings.Contains(lowerOutput, "returned error: 401"), strings.Contains(lowerOutput, "returned error: 403"):
		return step + " was denied. Check the resource manager's Git credentials and repository permissions."
	case strings.Contains(lowerOutput, "host key verification failed"):
		return step + " could not verify the Git server's SSH host key. Check the resource manager's SSH configuration."
	case strings.Contains(lowerOutput, "ssl certificate problem"), strings.Contains(lowerOutput, "certificate verification failed"):
		return step + " could not verify the Git server's certificate. Check the resource manager's certificate trust."
	case strings.Contains(lowerOutput, "could not resolve host"), strings.Contains(lowerOutput, "could not resolve hostname"),
		strings.Contains(lowerOutput, "failed to connect"), strings.Contains(lowerOutput, "connection refused"),
		strings.Contains(lowerOutput, "connection timed out"), strings.Contains(lowerOutput, "network is unreachable"):
		return step + " could not reach the Git server. Check the hostname and the resource manager's network connection."
	case action == "clone" && strings.Contains(lowerOutput, "fatal: repository ") && strings.Contains(lowerOutput, "' does not exist"):
		return "Git could not find the repository. Check that the path exists on the resource manager's machine."
	case strings.Contains(lowerOutput, "repository not found"), strings.Contains(lowerOutput, "does not appear to be a git repository"),
		strings.Contains(lowerOutput, "returned error: 404"), strings.Contains(lowerOutput, "could not read from remote repository"),
		strings.Contains(lowerOutput, "fatal: repository ") && strings.Contains(lowerOutput, "' not found"):
		return step + " could not access the repository. Check its URL or path and the resource manager's Git access."
	case strings.Contains(lowerOutput, "not a git repository"):
		return step + " needs a Git working tree. Check the resource's repository."
	case strings.Contains(lowerOutput, "non-fast-forward"), strings.Contains(lowerOutput, "not possible to fast-forward"),
		strings.Contains(lowerOutput, "(fetch first)"):
		return step + " requires reconciling the local and remote commits before retrying."
	case strings.Contains(lowerOutput, "would be overwritten"):
		return step + " would overwrite local changes. Commit or stash them before retrying."
	case strings.Contains(lowerOutput, "couldn't find remote ref"), strings.Contains(lowerOutput, "no such ref was fetched"):
		return step + " could not find the configured branch on the remote. Check the branch name."
	case strings.Contains(lowerOutput, "no tracking information"), strings.Contains(lowerOutput, "has no upstream branch"):
		return step + " requires an upstream branch. Set it in the resource's repository."
	case strings.Contains(lowerOutput, "[remote rejected]"), strings.Contains(lowerOutput, "protected branch"):
		return "The Git server rejected the push. Check its branch rules and write permissions."
	case strings.Contains(lowerOutput, "no space left on device"):
		return step + " ran out of storage. Free space on the resource manager's machine."
	case strings.Contains(lowerOutput, "permission denied"), strings.Contains(lowerOutput, "read-only file system"), errors.Is(err, os.ErrPermission):
		return diagnostic.Failure(step, err, output) + " Check filesystem permissions for the repository."
	case action == "clone":
		return diagnostic.Failure(step, err, output) + " Verify the clone URL or path on the resource manager."
	case action == "push" || action == "pull" || action == "fetch":
		return diagnostic.Failure(step, err, output) + " Inspect this repository's configured remote on the resource manager."
	default:
		return diagnostic.Failure(step, err, output)
	}
}
