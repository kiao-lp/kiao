package apm

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"gopkg.in/yaml.v3"
)

var gitCommit = regexp.MustCompile("^[0-9a-f]{40}$")

type lockedDependency struct {
	Repo    string `yaml:"repo_url"`
	Host    string `yaml:"host"`
	Port    int    `yaml:"port"`
	Commit  string `yaml:"resolved_commit"`
	Ref     string `yaml:"resolved_ref"`
	Parent  string `yaml:"resolved_by"`
	Virtual bool   `yaml:"is_virtual"`
}

func (d lockedDependency) remoteKey() string {
	host := strings.ToLower(d.Host)
	if d.Port != 0 {
		host = net.JoinHostPort(host, strconv.Itoa(d.Port))
	}
	return host + "/" + strings.TrimSuffix(d.Repo, ".git")
}

func readLockedDependencies(directory string) []lockedDependency {
	var lock struct {
		Dependencies []lockedDependency `yaml:"dependencies"`
	}
	data, err := os.ReadFile(filepath.Join(directory, "apm.lock.yaml"))
	if err != nil || yaml.Unmarshal(data, &lock) != nil {
		return nil
	}
	return lock.Dependencies
}

func seedRemoteKey(remote string) string {
	if parsed, err := url.Parse(remote); err == nil && parsed.Host != "" {
		return strings.ToLower(parsed.Host) + "/" + strings.TrimSuffix(strings.TrimPrefix(parsed.Path, "/"), ".git")
	}
	_, address, scp := strings.Cut(remote, "@")
	host, path, hasPath := strings.Cut(address, ":")
	if scp && hasPath {
		return strings.ToLower(host) + "/" + strings.TrimSuffix(path, ".git")
	}
	return ""
}

// A frozen install selects Git objects by commit. For an editable install only
// mirror explicit, unchanged tag or commit pins; branches must reach the remote.
func (c Compiler) installGitEnvironment(ctx context.Context, directory string, locked []lockedDependency, frozen bool) []string {
	commits := map[string][]lockedDependency{}
	for _, dep := range locked {
		if dep.Host != "" && dep.Repo != "" {
			key := dep.remoteKey()
			commits[key] = append(commits[key], dep)
		}
	}
	if len(commits) == 0 {
		return nil
	}
	var pins map[string]gitPin
	if !frozen {
		pins = manifestGitPins(directory)
		if len(pins) == 0 {
			return nil
		}
		// A newly declared remote or a changed graph can share a URL prefix
		// with a locked dependency. Let APM resolve the new graph normally.
		for key := range pins {
			if len(commits[key]) == 0 {
				return nil
			}
		}
	}
	n, _ := strconv.Atoi(os.Getenv("GIT_CONFIG_COUNT"))
	var env []string
	candidates := c.seedRepositories(ctx, commits)
	// A parent's immutable Git manifest can establish a transitive request.
	// Never infer an editable dependency's requested ref from its lock alone.
	parentPins := map[string]map[string]gitPin{}
	for len(candidates) > 0 && ctx.Err() == nil {
		before := len(candidates)
		for key, paths := range candidates {
			deps := commits[key]
			pin := pins[key].ref
			if _, direct := pins[key]; !frozen && !direct {
				pin = transitiveSeedPin(deps, key, parentPins)
			}
			if !frozen && pin == "" {
				continue
			}
			delete(candidates, key)
			path, local := readableSeed(ctx, directory, paths, deps, frozen, pin)
			if path == "" {
				continue
			}
			for _, prefix := range seedRemotePrefixes(key, commits) {
				env = append(env, fmt.Sprintf("GIT_CONFIG_KEY_%d=url.%s.insteadOf", n, local),
					fmt.Sprintf("GIT_CONFIG_VALUE_%d=%s", n, prefix))
				n++
			}
			if !frozen {
				parentPins[key] = committedGitPins(ctx, path, deps)
			}
		}
		if len(candidates) == before {
			break
		}
	}
	if len(env) > 0 {
		env = append(env, fmt.Sprintf("GIT_CONFIG_COUNT=%d", n))
	}
	return env
}

func readableSeed(ctx context.Context, directory string, paths []string, deps []lockedDependency, frozen bool, pin string) (string, string) {
	for _, path := range paths {
		if !seedHasPins(ctx, path, deps, frozen, pin) {
			continue
		}
		local := (&url.URL{Scheme: "file", Path: filepath.ToSlash(path)}).String()
		// A checkout can contain the commit while the host disallows file transport.
		probe := exec.CommandContext(ctx, "git", "ls-remote", "--", local, "HEAD")
		probe.Dir, probe.Env = directory, append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
		if probe.Run() == nil {
			return path, local
		}
	}
	return "", ""
}

func committedGitPins(ctx context.Context, path string, deps []lockedDependency) map[string]gitPin {
	for _, dep := range deps {
		if !dep.Virtual {
			data, err := exec.CommandContext(ctx, "git", "-C", path, "show", dep.Commit+":apm.yml").Output()
			if err == nil {
				return parseManifestGitPins(data)
			}
			break
		}
	}
	return nil
}

func transitiveSeedPin(deps []lockedDependency, key string, parents map[string]map[string]gitPin) string {
	var pin string
	for _, dep := range deps {
		if dep.Virtual && dep.Ref == dep.Commit {
			continue // subpackage carried by the verified outer commit
		}
		host, _, _ := strings.Cut(dep.remoteKey(), "/")
		request := parents[host+"/"+dep.Parent][key].ref
		if dep.Parent == "" || request == "" || (pin != "" && pin != request) {
			return ""
		}
		pin = request
	}
	return pin
}

func (c Compiler) seedRepositories(ctx context.Context, commits map[string][]lockedDependency) map[string][]string {
	found := map[string][]string{}
	add := func(path, remote string) {
		key := seedRemoteKey(remote)
		if len(commits[key]) > 0 {
			found[key] = append(found[key], path)
		}
	}
	for _, root := range c.GitSeeds {
		data, err := os.ReadFile(filepath.Join(root, "catalogue.json"))
		if err != nil {
			slog.Warn("cannot read optional APM Git seed", "directory", root, "error", err)
			continue
		}
		var catalogue struct {
			Resources []struct {
				Name   string `json:"name"`
				Remote string `json:"remote"`
			} `json:"resources"`
		}
		if err = json.Unmarshal(data, &catalogue); err != nil {
			slog.Warn("invalid APM Git seed catalogue", "directory", root, "error", err)
			continue
		}
		for _, resource := range catalogue.Resources {
			if !filepath.IsLocal(resource.Name) || filepath.Base(resource.Name) != resource.Name {
				continue
			}
			path, err := filepath.Abs(filepath.Join(root, resource.Name))
			if err == nil {
				add(path, resource.Remote)
			}
		}
	}
	for _, root := range c.RepositoryRoots {
		if root == "" || ctx.Err() != nil {
			continue
		}
		entries, _ := os.ReadDir(root)
		for _, entry := range entries {
			if ctx.Err() != nil {
				break
			}
			if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") {
				continue
			}
			path := filepath.Join(root, entry.Name())
			if _, err := os.Stat(filepath.Join(path, ".git")); err != nil {
				continue
			}
			// Read the configured URL, before any machine-specific insteadOf rules.
			out, _ := exec.CommandContext(ctx, "git", "-C", path, "config", "--local", "--get-regexp", `^remote\..*\.url$`).Output()
			for line := range strings.SplitSeq(string(out), "\n") {
				_, remote, _ := strings.Cut(line, " ")
				add(path, remote)
			}
		}
	}
	return found
}

func seedRemotePrefixes(key string, commits map[string][]lockedDependency) []string {
	var prefixes []string
	// APM can omit .git. Git's prefix matching must preserve other locked remotes.
suffixes:
	for _, suffix := range []string{"", ".git"} {
		prefix := key + suffix
		for other := range commits {
			if other != key && strings.HasPrefix(other, prefix) {
				continue suffixes
			}
		}
		host, repo, _ := strings.Cut(prefix, "/")
		prefixes = append(prefixes, "https://"+prefix, "ssh://git@"+prefix)
		if !strings.Contains(host, ":") {
			prefixes = append(prefixes, "git@"+host+":"+repo)
		}
	}
	return prefixes
}

func seedHasPins(ctx context.Context, path string, deps []lockedDependency, frozen bool, pin string) bool {
	if _, err := os.Stat(filepath.Join(path, ".git")); err != nil {
		return false
	}
	for _, dep := range deps {
		if !gitCommit.MatchString(dep.Commit) {
			return false
		}
		if frozen || pin == dep.Commit {
			// APM requires the commit to be reachable from a branch or tag on the selected origin.
			refs, err := exec.CommandContext(ctx, "git", "-C", path, "for-each-ref", "--count=1",
				"--format=%(refname)", "--contains", dep.Commit, "refs/heads/", "refs/tags/").Output()
			if err != nil || len(refs) == 0 {
				return false
			}
			continue
		}
		if pin == "" || (pin != dep.Ref && !(dep.Virtual && dep.Ref == dep.Commit)) {
			return false
		}
		out, err := exec.CommandContext(ctx, "git", "-C", path, "rev-parse", "--verify", "refs/tags/"+pin+"^{commit}").Output()
		if err != nil || strings.TrimSpace(string(out)) != dep.Commit {
			return false
		}
	}
	return true
}

type gitPin struct{ remote, ref string }

// Prefer the remote resolver when the manifest uses shorthand, ranges, multiple
// refs for a repository or any other form whose exact revision is unknown here.
func manifestGitPins(directory string) map[string]gitPin {
	data, err := os.ReadFile(filepath.Join(directory, "apm.yml"))
	if err != nil {
		return nil
	}
	return parseManifestGitPins(data)
}

func parseManifestGitPins(data []byte) map[string]gitPin {
	var manifest struct {
		Dependencies struct {
			APM []yaml.Node `yaml:"apm"`
		} `yaml:"dependencies"`
	}
	if yaml.Unmarshal(data, &manifest) != nil {
		return nil
	}
	pins := map[string]gitPin{}
	for _, node := range manifest.Dependencies.APM {
		var dep struct{ Git, Ref, Path string }
		if node.Decode(&dep) != nil {
			return nil
		}
		if dep.Git == "" && dep.Path != "" {
			continue
		}
		key := seedRemoteKey(dep.Git)
		if key == "" {
			return nil
		}
		if previous, exists := pins[key]; exists && previous.ref != dep.Ref {
			return nil
		}
		pins[key] = gitPin{dep.Git, dep.Ref}
	}
	return pins
}
