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

// Git opens the private key through a descriptor owned by its waiting parent.
// ssh may close inherited descriptors before it opens IdentityFile.
func gitSSH(ctx context.Context, keys []Values, args []string, exclusive bool) error {
	var options []string
	for _, v := range keys {
		if v.Secret == "" {
			continue
		}
		if !exclusive && v.URL != "" {
			u, err := url.Parse(v.URL)
			if err != nil {
				continue
			}
			match := false
			for _, arg := range args {
				_, host, ok := strings.Cut(arg, "@")
				if !ok {
					host = arg
				}
				if strings.EqualFold(host, u.Hostname()) {
					match = true
					break
				}
			}
			if !match {
				continue
			}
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

func RunGitSSH(path string, contextID credentialstore.Context, only string, args []string) int {
	vault, err := credentialstore.Load(path)
	if err == nil {
		entries := vault.Entries(contextID)
		var keys []Values
		if only != "" {
			keys = append(keys, entries[only].Values)
		} else {
			for _, id := range slices.Sorted(maps.Keys(entries)) {
				if strings.HasPrefix(id, GitPrefix) {
					keys = append(keys, entries[id].Values)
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
