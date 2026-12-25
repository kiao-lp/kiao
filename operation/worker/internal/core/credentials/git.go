package credentials

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"

	"kiao/credentialstore"
	faults "kiao/worker/internal/core/errors"
	"kiao/worker/internal/core/filesystem"
)

// GitSSHHosts reads the effective fetch and push URLs without contacting a remote.
func GitSSHHosts(ctx context.Context, root string) ([]string, error) {
	remotes, err := exec.CommandContext(ctx, "git", "-C", root, "remote", "-v").Output()
	if err != nil {
		return nil, err
	}
	hosts := map[string]bool{}
	for _, line := range strings.Split(string(remotes), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		raw := fields[1]
		var host string
		if u, err := url.Parse(raw); err == nil && u.Scheme == "ssh" {
			host = u.Hostname()
			if u.User != nil {
				host = u.User.Username() + "@" + host
			}
		} else if before, _, ok := strings.Cut(raw, ":"); ok && !strings.Contains(raw, "://") && !strings.Contains(before, "/") {
			host = before
		}
		if host == "" || hosts[host] {
			continue
		}
		hosts[host] = true
	}
	return slices.Sorted(maps.Keys(hosts)), nil
}

func matchesGitHost(raw string, hosts []string) bool {
	if raw == "" {
		return len(hosts) > 0
	}
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	for _, arg := range hosts {
		if _, host, ok := strings.Cut(arg, "@"); ok {
			arg = host
		}
		if strings.EqualFold(arg, u.Hostname()) {
			return true
		}
	}
	return false
}

// HostGitKeys returns only conventional identities the SSH hook would try for
// this repository. A pinned key needs an explicit execution profile grant.
func (s Snapshot) HostGitKeys(ctx context.Context, root string) ([]string, error) {
	ids := s.IDs(GitPrefix)
	if len(ids) == 0 {
		return nil, nil
	}
	hosts, err := GitSSHHosts(ctx, root)
	if err != nil {
		if _, statErr := os.Stat(filepath.Join(root, ".git")); errors.Is(statErr, os.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	return slices.DeleteFunc(ids, func(id string) bool {
		v := s.Values(id)
		return v.HostKey != "" || v.Secret == "" || !matchesGitHost(v.URL, hosts)
	}), nil
}

// Git opens the private key through a descriptor owned by its waiting parent.
// ssh may close inherited descriptors before it opens IdentityFile.
func gitSSH(ctx context.Context, keys []Values, args []string, exclusive bool) error {
	var options []string
	for _, v := range keys {
		if v.Secret == "" {
			continue
		}
		if !exclusive && v.URL != "" && !matchesGitHost(v.URL, args) {
			continue
		}
		key, err := keyFile(v.Secret)
		if err != nil {
			return err
		}
		defer key.Close()
		options = append(options, "-i", fmt.Sprintf("/proc/%d/fd/%d", os.Getpid(), key.Fd()))
	}
	if len(options) == 0 {
		return errors.New("no Git SSH credential for this host")
	}
	// Read the host routing and trust settings, excluding any IdentityFile outside the store.
	// The SSH agent can unlock a matching selected key. IdentitiesOnly excludes unrelated keys.
	resolved, err := exec.CommandContext(ctx, "ssh", append([]string{"-G"}, args...)...).Output()
	if err != nil {
		return err
	}
	options = append(options, "-F", "/dev/null", "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "PreferredAuthentications=publickey")
	for _, line := range strings.Split(string(resolved), "\n") {
		name, _, _ := strings.Cut(line, " ")
		switch name {
		case "hostname", "user", "port", "proxycommand", "proxyjump", "hostkeyalias", "userknownhostsfile", "globalknownhostsfile", "knownhostscommand", "identityagent", "checkhostip", "hostkeyalgorithms", "pubkeyacceptedalgorithms":
			options = append(options, "-o", line)
		case "stricthostkeychecking":
			if !exclusive {
				options = append(options, "-o", line)
			}
		}
	}
	if exclusive {
		options = append(options, "-o", "StrictHostKeyChecking=yes")
	}
	cmd := exec.CommandContext(ctx, "ssh", append(options, args...)...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	return cmd.Run()
}

// RunGitHook dispatches the host-side form of core.sshCommand for Git consumers.
func RunGitHook() bool {
	if len(os.Args) < 6 || os.Args[1] != "credential-git-ssh" || os.Args[2] == "--channel" {
		return false
	}
	scope := credentialstore.Context{RootID: os.Args[3], LegacyScope: os.Args[4]}
	os.Exit(RunGitSSH(os.Args[2], scope, os.Args[5], os.Args[6:]))
	return true
}

func RunGitSSH(path string, contextID credentialstore.Context, only string, args []string) int {
	vault, err := credentialstore.Load(path)
	if err == nil {
		entries := vault.Entries(contextID)
		var keys []Values
		if only != "" {
			v := entries[only].Values
			if v.HostKey != "" {
				op, err := ParseGitCommand(args)
				if err != nil || op.Method != GitRead {
					return 1
				}
				c, err := BindGit(v, op)
				if err != nil || c.Run(context.Background(), os.Stdin, os.Stdout) != nil {
					return 1
				}
				return 0
			}
			keys = append(keys, v)
		} else {
			for _, id := range slices.Sorted(maps.Keys(entries)) {
				v := entries[id].Values
				// Pinned keys belong to explicit profile grants and the named read test.
				if strings.HasPrefix(id, GitPrefix) && v.HostKey == "" && v.Secret != "" {
					keys = append(keys, v)
				}
			}
			// Prefer repository-specific keys when the host limits authentication attempts.
			slices.SortStableFunc(keys, func(a, b Values) int {
				if a.URL != "" && b.URL == "" {
					return -1
				}
				if a.URL == "" && b.URL != "" {
					return 1
				}
				return 0
			})
		}
		if len(keys) == 0 {
			// Preserve the default OpenSSH behavior on installations without managed keys.
			ssh := os.Getenv("GIT_SSH")
			if ssh == "" {
				ssh = "ssh"
			}
			cmd := exec.Command(ssh, args...)
			cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
			err = cmd.Run()
		} else {
			err = gitSSH(context.Background(), keys, args, only != "")
		}
	}
	if err == nil {
		return 0
	}
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		return exit.ExitCode()
	}
	fmt.Fprintln(os.Stderr, "Could not open the Git SSH credential or start ssh.")
	return 1
}

func shellWord(value string) string { return "'" + strings.ReplaceAll(value, "'", "'\"'\"'") + "'" }

func (s *Store) gitCommand(id string) (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	location := s.location.Context
	return shellWord(exe) + " credential-git-ssh " + shellWord(s.path) + " " +
		shellWord(location.RootID) + " " + shellWord(location.LegacyScope) + " " + shellWord(id), nil
}

// Worker and co-located resource manager both include this nonsecret Git configuration.
func (s *Store) InstallGit(state string) error {
	path := filepath.Join(state, "git-ssh.conf")
	command, err := s.gitCommand("")
	if err != nil {
		return err
	}
	value := strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(command)
	config := "[core]\n\tsshCommand = \"" + value + "\"\n"
	if data, err := os.ReadFile(path); err == nil && string(data) == config {
		return nil
	}
	return filesystem.WriteFileAtomic(path, []byte(config), 0600)
}

func (s *Store) TestGit(ctx context.Context, id string, v Values) error {
	if v.URL == "" {
		return faults.Invalid("Enter the SSH URL of a repository this key can read.")
	}
	command, err := s.gitCommand(id)
	if err != nil {
		return err
	}
	cmd := exec.CommandContext(ctx, "git", "ls-remote", "--", v.URL, "HEAD")
	cmd.Env = append(os.Environ(), "GIT_SSH_COMMAND="+command, "GIT_SSH_VARIANT=ssh", "GIT_TERMINAL_PROMPT=0", "GIT_ALLOW_PROTOCOL=ssh")
	if cmd.Run() != nil {
		return faults.Invalid("Git could not read the repository with this key. Check the URL, host key and repository access.")
	}
	return nil
}
