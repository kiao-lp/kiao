package apm

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"

	"kiao/agentic-resource-manager/core/entities"
	"kiao/agentic-resource-manager/lib/diagnostic"
)

type Compiler struct {
	Binary          string
	GitSeeds        []string
	RepositoryRoots []string
}

func (c Compiler) Run(ctx context.Context, directory string, args ...string) ([]byte, error) {
	started := time.Now()
	ctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()
	step := "APM"
	if len(args) > 0 {
		step += " " + args[0]
	}
	binary := c.Binary
	if binary == "" {
		binary = "apm"
	}
	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.Dir = directory
	cmd.Env = append(os.Environ(), "NO_COLOR=1", "COLUMNS=240", "PYTHONUNBUFFERED=1", "GIT_TERMINAL_PROMPT=0", "LC_ALL=C.UTF-8")
	var locked []lockedDependency
	frozen := slices.Contains(args, "--frozen")
	if len(args) > 0 && args[0] == "install" {
		cmd.Args = append(cmd.Args, "--verbose")
		if !frozen {
			// Draft resolution must update the lock even when the manager runs in CI.
			cmd.Args = append(cmd.Args, "--no-frozen")
		}
		locked = readLockedDependencies(directory)
		env := c.installGitEnvironment(ctx, directory, locked, frozen)
		cmd.Env = append(cmd.Env, env...)
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return nil, apmTimeout(step, started, "The deadline expired while checking local Git dependencies.")
		}
	}
	// Git subprocesses can keep the output pipe open after APM is killed.
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		if errors.Is(err, syscall.ESRCH) {
			return os.ErrProcessDone
		}
		return err
	}
	cmd.WaitDelay = time.Second
	output, err := cmd.CombinedOutput()
	if err != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return nil, apmTimeout(step, started, apmProgress(string(output)))
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		details := installDiagnostic{directory: directory, env: cmd.Env, locked: locked, frozen: frozen}
		return nil, details.failure(ctx, step, diagnostic.Clean(string(output)), err)
	}
	return output, nil
}

func apmTimeout(step string, started time.Time, detail string) error {
	if detail == "" {
		detail = "APM did not report which dependency or phase was active."
	}
	return &entities.OperationError{
		Message: fmt.Sprintf("%s timed out after %s. %s", step, time.Since(started).Round(time.Millisecond), detail),
		Cause:   context.DeadlineExceeded,
	}
}

const repositoryID = `[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)+`

var (
	missingLocalDependency = regexp.MustCompile(`Local package path does not exist: ((?:\./|\.\./)[A-Za-z0-9._/-]{1,120})\.\s`)
	manifestLine           = regexp.MustCompile(`/apm\.yml["'], line ([0-9]{1,9})`)
	resolvingDependency    = regexp.MustCompile(`^\[>\] Resolving (` + repositoryID + `)\.\.\.$`)
	completedPhase         = regexp.MustCompile(`^Phase: ([a-z_]{1,30}) -> `)
	failedDependency       = regexp.MustCompile(`(?i)(?:Failed to download dependency|Failed to resolve transitive dep|No matching tag for(?: transitive dep)?)\s+(` + repositoryID + `)\s*(?::|\()`)
	deniedGitTransport     = regexp.MustCompile(`transport '(file|https?|ssh)' not allowed`)
	unsupportedLockVersion = regexp.MustCompile(`(?i)unsupported lockfile version ['"]?([0-9]{1,6})\b`)
	missingNoFrozenOption  = regexp.MustCompile(`(?i)no such option:?\s+['"]?--no-frozen(?:['".\s]|$)`)
)

// Report only recognized progress and repository identifiers from APM output.
// Command diagnostics can include credentials.
func apmProgress(output string) string {
	var last string
	for line := range strings.SplitSeq(output, "\n") {
		line = strings.TrimSpace(line)
		if match := resolvingDependency.FindStringSubmatch(line); match != nil && len(match[1]) <= 160 {
			last = fmt.Sprintf("APM last reported resolving dependency %q.", match[1])
		} else if match := completedPhase.FindStringSubmatch(line); match != nil {
			phase := strings.ReplaceAll(match[1], "_", " ")
			last = fmt.Sprintf("The last completed APM phase was %q.", phase)
		} else if line == "[>] Installing dependencies from apm.yml..." {
			last = "APM last reported starting dependency installation from apm.yml."
		}
	}
	return last
}

func (d installDiagnostic) failure(ctx context.Context, step, output string, err error) error {
	failure := func(message string) error { return &entities.OperationError{Message: message, Cause: err} }
	sourceError := func(message string) error {
		if d.frozen {
			return &entities.OperationError{Message: message + " Correct the source and publish a new version to change the locked package.", Cause: errors.Join(entities.ErrInvalid, err)}
		}
		return failure(message)
	}
	lowerOutput := strings.Join(strings.Fields(strings.ToLower(output)), " ")
	if version := unsupportedLockVersion.FindStringSubmatch(output); version != nil {
		return failure(fmt.Sprintf("The resource manager's APM CLI cannot read lockfile format %s. Install the apm-cli version pinned in the KIAO resource catalogue on the manager, check KIAO_APM_BINARY, then retry preparing this package.", version[1]))
	}
	if missingNoFrozenOption.MatchString(output) {
		return failure("The resource manager's APM CLI does not support --no-frozen. Install the apm-cli version pinned in the KIAO resource catalogue on the manager, check KIAO_APM_BINARY, then retry installing draft dependencies.")
	}
	if match := failedDependency.FindStringSubmatchIndex(output); match != nil {
		repo := output[match[2]:match[3]]
		if len(repo) <= 160 {
			// Parallel downloads can fail for different reasons. Keep the nested
			// Git failure with the dependency that reported it.
			block, _, _ := strings.Cut(output[match[0]:], "\nPhase:")
			start := match[1] - match[0]
			if next := failedDependency.FindStringIndex(block[start:]); next != nil {
				block = block[:start+next[0]]
			}
			return failure(d.fetchFailure(ctx, repo, block, err))
		}
	}
	// A failed Git download can also make frozen validation report missing
	// declarations. Only diagnose the lock when no download failure explains it.
	if d.frozen {
		if reason := frozenLockProblem(output); reason != "" {
			cause := errors.Join(entities.ErrInvalid, err)
			if strings.HasPrefix(reason, "files recorded in apm.lock.yaml are missing from disk.") {
				cause = errors.Join(cause, entities.ErrAPMMissingLockedFiles)
			}
			return &entities.OperationError{Message: reason + " Run Install draft dependencies to regenerate the lockfile, then publish a new agent version.", Cause: cause}
		}
	}
	switch {
	case errors.Is(err, exec.ErrNotFound), errors.Is(err, os.ErrNotExist), errors.Is(err, os.ErrPermission):
		return failure("APM could not start. Check the APM installation and KIAO_APM_BINARY on the resource manager's machine.")
	case strings.Contains(lowerOutput, "no apm.yml found"):
		return sourceError("APM could not find apm.yml. Add it to the root of the resource repository.")
	case strings.Contains(lowerOutput, "failed to parse apm.yml"), strings.Contains(lowerOutput, "invalid yaml format"):
		if location := manifestLine.FindStringSubmatch(output); location != nil {
			return sourceError(fmt.Sprintf("APM could not read apm.yml. Check the YAML near line %s.", location[1]))
		}
		return sourceError("APM could not read apm.yml. Check its YAML syntax and dependency declarations.")
	case strings.Contains(lowerOutput, "apm.lock.yaml is out of sync"), strings.Contains(lowerOutput, "--frozen requires apm.lock.yaml"),
		strings.Contains(lowerOutput, "--frozen could not read apm.lock.yaml"), strings.Contains(lowerOutput, "--frozen cannot read the lockfile"),
		strings.Contains(lowerOutput, "replacement rules differ from apm.lock.yaml"):
		return sourceError("APM could not use apm.lock.yaml. Regenerate it from apm.yml and commit the updated lockfile.")
	case strings.Contains(lowerOutput, "local package path does not exist"):
		if path := missingLocalDependency.FindStringSubmatch(output); path != nil {
			return sourceError(fmt.Sprintf("APM could not find the local dependency %q. Restore it or correct its path in apm.yml.", path[1]))
		}
		return sourceError("APM could not find a local dependency. Check the paths in apm.yml on the resource manager's machine.")
	case strings.Contains(lowerOutput, "circular dependencies"):
		return sourceError("APM found a dependency cycle. Remove one link in the cycle from the affected manifests.")
	case strings.Contains(lowerOutput, "incompatible immutable requirements"):
		return sourceError(diagnostic.Failure(step, err, output) + " Align the conflicting Git refs in the affected manifests and regenerate apm.lock.yaml.")
	case strings.Contains(lowerOutput, "rename the local skill"):
		return sourceError(diagnostic.Failure(step, err, output) + " A local skill conflicts with a package projection. Rename the local skill or adjust the skills selected in apm.yml.")
	case strings.Contains(lowerOutput, "no space left on device"):
		return failure(step + " ran out of storage. Free space on the resource manager's machine.")
	case strings.Contains(lowerOutput, "permission denied") && !strings.Contains(lowerOutput, "permission denied (publickey"), strings.Contains(lowerOutput, "read-only file system"):
		return failure(diagnostic.Failure(step, err, output) + " Grant the resource manager access to the affected file or directory.")
	default:
		if reason := gitCause(lowerOutput, "a dependency"); reason != "" {
			return failure(reason)
		}
		message := diagnostic.Failure(step, err, output)
		if progress := apmProgress(output); progress != "" {
			message += " " + progress
		}
		return failure(message + " Inspect the APM command in the package checkout on the resource manager.")
	}
}

// FrozenInstallError names the lock disagreement and lists affected declarations
// or files on subsequent lines. Keep the first displayable example.
func frozenLockProblem(output string) string {
	var problem string
	for line := range strings.SplitSeq(output, "\n") {
		if _, reason, ok := strings.Cut(line, "--frozen: "); ok && problem == "" {
			if !strings.Contains(reason, "apm.lock.yaml") {
				continue
			}
			reason, _, _ = strings.Cut(reason, ". Run ")
			problem = diagnostic.Excerpt(reason)
			if problem == "" {
				problem = "APM could not replay the committed apm.lock.yaml"
			}
		} else if item, ok := strings.CutPrefix(strings.TrimSpace(line), "- "); ok && problem != "" {
			if detail := diagnostic.Excerpt(item); detail != "" {
				return strings.TrimRight(problem, ".") + ". " + strings.TrimRight(detail, ".") + "."
			}
		}
	}
	if problem != "" {
		return strings.TrimRight(problem, ".") + "."
	}
	return ""
}
