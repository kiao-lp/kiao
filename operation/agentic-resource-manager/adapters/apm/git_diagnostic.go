package apm

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/url"
	"os/exec"
	"regexp"
	"strings"
	"time"

	"kiao/agentic-resource-manager/lib/diagnostic"
)

type installDiagnostic struct {
	directory string
	env       []string
	locked    []lockedDependency
	frozen    bool
}

var safeRef = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/-]{0,159}$`)
var gitHost = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9.-]*(?::[0-9]+)?$`)
var missingBranch = regexp.MustCompile(`(?i)remote branch ([A-Za-z0-9._/-]{1,160}) not found in upstream`)

func (d installDiagnostic) dependencyPin(repo string) gitPin {
	pins := manifestGitPins(d.directory)
	for _, dep := range d.locked {
		if dep.Repo != repo || !gitHost.MatchString(dep.Host) {
			continue
		}
		key := dep.remoteKey()
		pin := pins[key]
		if pin.remote == "" {
			pin.remote = "https://" + key + ".git"
		}
		if d.frozen {
			pin.ref = dep.Ref
			if pin.ref == "" {
				pin.ref = dep.Commit
			}
		}
		return pin
	}
	for key, pin := range pins {
		_, path, _ := strings.Cut(key, "/")
		if path == repo {
			return pin
		}
	}
	return gitPin{}
}

func (d installDiagnostic) fetchFailure(ctx context.Context, repo, block string, err error) string {
	pin := d.dependencyPin(repo)
	if pin.ref == "" {
		if match := missingBranch.FindStringSubmatch(block); match != nil {
			pin.ref = match[1]
		}
	}
	dependency := fmt.Sprintf("dependency %q", repo)
	if safeRef.MatchString(pin.ref) {
		ref := pin.ref
		if gitCommit.MatchString(ref) {
			ref = ref[:12]
		}
		dependency += " at " + ref
	}
	if host, _, _ := strings.Cut(seedRemoteKey(pin.remote), "/"); gitHost.MatchString(host) {
		dependency += " on " + host
	}
	lowerOutput := strings.Join(strings.Fields(strings.ToLower(block)), " ")
	// APM prints suggestions for its transport plan before the actual Git error.
	if _, last, ok := strings.Cut(lowerOutput, "last error:"); ok {
		if reason := gitCause(last, dependency); reason != "" {
			return reason
		}
	}
	if reason := gitCause(lowerOutput, dependency); reason != "" {
		return reason
	}
	if strings.Contains(lowerOutput, "no matching tag for") {
		return "No Git tag satisfies the version requested for " + dependency + ". Choose an existing tag in apm.yml and publish a corrected version."
	}
	message := "APM could not fetch " + dependency + ". "
	detail := diagnostic.Detail(block)
	if detail == "" {
		if _, last, ok := strings.Cut(block, "Last error:"); ok {
			line, _, _ := strings.Cut(strings.TrimSpace(last), "\n")
			detail = diagnostic.Excerpt(line)
		} else if _, nested, ok := strings.Cut(block, ":"); ok {
			line, _, _ := strings.Cut(strings.TrimSpace(nested), "\n")
			if !strings.HasPrefix(strings.ToLower(line), "failed to clone") {
				detail = diagnostic.Excerpt(line)
			}
		}
	}
	if detail != "" {
		message += strings.TrimRight(detail, ".") + ". "
	}
	if probe := d.checkGitRef(ctx, pin); probe != "" {
		return message + probe
	}
	if detail == "" {
		message += diagnostic.Failure("The download", err, "") + " "
	}
	return message + "Inspect the dependency's Git remote and ref in apm.yml on the resource manager."
}

func gitCause(lowerOutput, dependency string) string {
	switch {
	case strings.Contains(lowerOutput, "not our ref"), strings.Contains(lowerOutput, "couldn't find remote ref"),
		strings.Contains(lowerOutput, "could not find remote branch"), missingBranch.MatchString(lowerOutput),
		strings.Contains(lowerOutput, "reference is not a tree"), strings.Contains(lowerOutput, "unadvertised object"):
		return "Git could not find the requested revision for " + dependency + ". Restore that revision in the repository or publish a new agent version with an available dependency."
	case strings.Contains(lowerOutput, "permission denied (publickey"):
		return "The SSH server rejected the resource manager's key for " + dependency + ". Grant that key read access to the repository or supply a managed checkout containing the locked commit."
	case strings.Contains(lowerOutput, "could not read username"), strings.Contains(lowerOutput, "could not read password"):
		return "Git could not obtain credentials for " + dependency + ". Configure a Git credential helper for the account running the resource manager."
	case strings.Contains(lowerOutput, "authorization failed"), strings.Contains(lowerOutput, "access denied"), strings.Contains(lowerOutput, "returned error: 403"):
		return "Git denied the resource manager read access to " + dependency + ". Grant repository read access to its Git account or supply a managed checkout containing the locked commit."
	case strings.Contains(lowerOutput, "authentication failed"), strings.Contains(lowerOutput, "returned error: 401"):
		return "APM could not authenticate to " + dependency + ". Check the resource manager's Git access to the repository or the bundled copy of its locked commit."
	case strings.Contains(lowerOutput, "host key verification failed"):
		return "Git could not verify the SSH server for " + dependency + ". Check the resource manager's SSH host configuration."
	case strings.Contains(lowerOutput, "ssl certificate problem"), strings.Contains(lowerOutput, "certificate verification failed"):
		return "Git could not verify the TLS certificate for " + dependency + ". Check the resource manager's certificate trust."
	case deniedGitTransport.MatchString(lowerOutput):
		transport := deniedGitTransport.FindStringSubmatch(lowerOutput)[1]
		return fmt.Sprintf("Git disallowed the %s transport for %s. Check the resource manager's Git transport configuration.", transport, dependency)
	case strings.Contains(lowerOutput, "could not resolve host"), strings.Contains(lowerOutput, "could not resolve proxy"),
		strings.Contains(lowerOutput, "name or service not known"):
		return "Git could not resolve the hostname for " + dependency + ". Check DNS and proxy settings on the resource manager."
	case strings.Contains(lowerOutput, "connection refused"):
		return "The Git server refused the connection for " + dependency + ". Check that the host and port in the Git remote are listening, then retry."
	case strings.Contains(lowerOutput, "failed to connect"), strings.Contains(lowerOutput, "could not connect to"), strings.Contains(lowerOutput, "connection timed out"),
		strings.Contains(lowerOutput, "network is unreachable"), strings.Contains(lowerOutput, "connection reset"):
		return "Git could not reach " + dependency + ". Restore the network connection from the resource manager and retry."
	case strings.Contains(lowerOutput, "repository not found"), strings.Contains(lowerOutput, "fatal: repository ") && strings.Contains(lowerOutput, "' not found"),
		strings.Contains(lowerOutput, "returned error: 404"), strings.Contains(lowerOutput, "does not appear to be a git repository"),
		strings.Contains(lowerOutput, "could not read from remote repository"):
		return "Git could not access the repository for " + dependency + ". Verify its URL and grant the resource manager read access if it is private."
	case strings.Contains(lowerOutput, "dubious ownership"):
		return "Git refused the repository for " + dependency + " because its owner differs from the resource manager's account. Verify its ownership on that machine."
	case strings.Contains(lowerOutput, "no space left on device"):
		return "Git ran out of storage while fetching " + dependency + ". Free space on the resource manager and retry."
	case strings.Contains(lowerOutput, "permission denied"), strings.Contains(lowerOutput, "read-only file system"):
		return "Git reported a permissions error while fetching " + dependency + ". Check that the resource manager can read the repository and write to its APM cache."
	case strings.Contains(lowerOutput, "configured local git mirror failed"):
		return "Git could not clone the configured local mirror for " + dependency + ". Restore read access to the mirror and verify that it contains the requested revision."
	}
	return ""
}

// APM sometimes reports only that all transports failed. Probe the declared Git
// source without downloading objects or confusing an unadvertised SHA with a missing ref.
func (d installDiagnostic) checkGitRef(ctx context.Context, pin gitPin) string {
	u, err := url.Parse(pin.remote)
	web := err == nil && u.Scheme == "https" && u.Host != "" && u.User == nil && u.RawQuery == "" && u.Fragment == ""
	ssh := strings.HasPrefix(pin.remote, "git@") || (err == nil && u.Scheme == "ssh" && u.Host != "")
	if !web && !ssh {
		return ""
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	args := []string{"ls-remote", "--exit-code", "--", pin.remote}
	namedRef := safeRef.MatchString(pin.ref) && !gitCommit.MatchString(pin.ref)
	if namedRef {
		args = append(args, "refs/heads/"+pin.ref, "refs/tags/"+pin.ref)
	}
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir, cmd.Env, cmd.WaitDelay = d.directory, d.env, time.Second
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	err = cmd.Run()
	switch {
	case ctx.Err() != nil:
		return "The follow-up Git remote check timed out. Restore connectivity from the resource manager and retry."
	case err == nil:
		return "A separate Git check could read the remote. Check that the requested commit can be downloaded and that the resource manager can write to its APM cache."
	case namedRef && cmd.ProcessState != nil && cmd.ProcessState.ExitCode() == 2:
		return fmt.Sprintf("The Git remote advertises no branch or tag named %q. Restore it or publish a new version with an available ref.", pin.ref)
	case errors.Is(err, exec.ErrNotFound):
		return "The resource manager could not start Git to check the dependency. Install Git on that machine."
	default:
		if reason := gitCause(strings.ToLower(stderr.String()), "the dependency"); reason != "" {
			return "The follow-up Git check failed. " + reason
		}
		return diagnostic.Failure("The follow-up Git remote check", err, stderr.String())
	}
}
