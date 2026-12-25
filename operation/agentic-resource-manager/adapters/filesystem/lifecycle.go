package filesystem

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"kiao/agentic-resource-manager/core/entities"
)

func cloneName(remote string) (string, error) {
	if strings.HasPrefix(remote, "-") || strings.ContainsAny(remote, "\x00\r\n") {
		return "", entities.Invalidf("invalid Git repository URL")
	}
	name := remote
	if parsed, err := url.Parse(remote); err == nil && (parsed.Host != "" || parsed.Scheme == "file") && parsed.Path != "" {
		name = parsed.Path
	} else if host, path, ok := strings.Cut(remote, ":"); ok && !strings.ContainsAny(host, "/\\") && !filepath.IsAbs(remote) {
		name = path
	}
	name = strings.TrimSuffix(filepath.Base(strings.TrimRight(name, "/")), ".git")
	if !validRepositoryName(name) {
		return "", entities.Invalidf("invalid Git repository name")
	}
	return name, nil
}

func (s *Store) cloneAgent(ctx context.Context, repository, destination string, options ...string) error {
	// Relative filesystem paths are interpreted from the manager's agent directory.
	if host, _, remote := strings.Cut(repository, ":"); !filepath.IsAbs(repository) && (!remote || strings.ContainsAny(host, "/\\")) {
		path, err := filepath.Abs(filepath.Join(s.AgentRoot, repository))
		if err != nil {
			return err
		}
		repository = path
	}
	args := append([]string{"clone", "--origin", "origin"}, options...)
	if _, err := s.git(ctx, "", append(args, "--", repository, destination)...); err != nil {
		return entities.Invalidf("Could not access the Git repository. %s", err)
	}
	return s.checkoutAgentBranch(ctx, destination)
}

func readClonedAgent(dir string) (*entities.Agent, error) {
	if _, err := os.Lstat(filepath.Join(dir, configurationFile)); err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	agent, err := readDraftMetadata(dir)
	if err == nil {
		err = readAgentDefinition(agent, definitionFile(dir), workingFileReader(dir))
	}
	if err == nil {
		_, err = readReleaseManifest(dir)
	}
	if err != nil {
		return nil, entities.Invalidf("Invalid agent package. %s", err)
	}
	return agent, nil
}

func (s *Store) InspectRepository(ctx context.Context, repository string) (*entities.Agent, error) {
	name, err := cloneName(repository)
	if err != nil {
		return nil, err
	}
	staging, err := os.MkdirTemp("", "kiao-agent-inspect-*")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(staging)
	dir := filepath.Join(staging, name)
	if err := s.cloneAgent(ctx, repository, dir, "--depth=1", "--no-single-branch", "--no-tags", "--no-local"); err != nil {
		return nil, err
	}
	return readClonedAgent(dir)
}

func (s *Store) ImportAgent(ctx context.Context, remote string, newDraft func(project string) (*entities.Agent, error)) (*entities.Agent, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.AgentRoot == "" {
		return nil, entities.Invalidf("no agent directory configured")
	}
	name, err := cloneName(remote)
	if err != nil {
		return nil, err
	}
	root, err := filepath.Abs(s.AgentRoot)
	if err != nil {
		return nil, err
	}
	if err = os.MkdirAll(root, 0755); err != nil {
		return nil, err
	}
	if r := s.snapshot.byName[name]; r != nil {
		return nil, r.readOnly()
	}
	destination := filepath.Join(root, name)
	if _, err = os.Lstat(destination); err == nil {
		return nil, entities.Conflictf("Repository %q already exists on the resource manager's machine.", name)
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	staging, err := os.MkdirTemp(root, ".clone-*")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(staging)
	dir := filepath.Join(staging, name)
	if err = s.cloneAgent(ctx, remote, dir); err != nil {
		return nil, err
	}
	agent, err := readClonedAgent(dir)
	if err != nil {
		return nil, err
	}
	initialize := agent == nil
	if initialize {
		if newDraft == nil {
			return nil, entities.Invalidf("Choose a Git repository that contains a KIAO agent to import.")
		}
		agent, err = newDraft(name)
		if err != nil {
			return nil, err
		}
	}
	existing, err := s.list(ctx)
	if err != nil {
		return nil, err
	}
	for _, one := range existing {
		if one.ID == agent.ID || strings.EqualFold(one.Name, agent.Name) {
			return nil, entities.Conflictf("agent %s is already installed", one.Name)
		}
	}
	if initialize {
		err = s.initializeRemoteAgent(ctx, dir, name, agent)
	} else {
		err = s.restoreImportedAgent(ctx, dir)
	}
	if err != nil {
		return nil, err
	}
	if err = os.Rename(dir, destination); err != nil {
		return nil, err
	}
	_, agent, err = s.find(ctx, agent.ID)
	return agent, err
}

func (s *Store) checkoutAgentBranch(ctx context.Context, dir string) error {
	if _, err := s.git(ctx, dir, "rev-parse", "--verify", "--quiet", "HEAD^{commit}"); err == nil {
		return nil
	}
	output, err := s.git(ctx, dir, "for-each-ref", "--format=%(refname)", "refs/remotes/origin")
	if err != nil {
		return err
	}
	branches := strings.Fields(string(output))
	switch len(branches) {
	case 0:
		return nil
	case 1:
		_, err = s.git(ctx, dir, "switch", "--track", branches[0])
		return err
	default:
		return entities.Conflictf("set the Git repository's default branch before adding it")
	}
}

func (s *Store) restoreImportedAgent(ctx context.Context, dir string) error {
	if err := clearManagedSkillProjections(dir); err != nil {
		return err
	}
	args := []string{"install", "--trust-transitive-mcp"}
	if _, err := os.Stat(filepath.Join(dir, "apm.lock.yaml")); err == nil {
		args = append(args, "--frozen")
	}
	_, err := s.compiler.Run(ctx, dir, args...)
	if err == nil {
		return s.compileAgent(ctx, dir)
	}
	if !errors.Is(err, entities.ErrAPMMissingLockedFiles) {
		return err
	}
	// A compiled AGENTS.md can take the place of Claude rules in a working
	// tree. Check the same commit in the publication's deployment layout.
	if _, err = s.buildDeployment(ctx, dir, "HEAD"); err != nil {
		return err
	}
	// Discard the failed install's changes in this temporary clone before
	// moving it into the agent store.
	if _, err = s.git(ctx, dir, "restore", "--source=HEAD", "--staged", "--worktree", "--", "."); err != nil {
		return err
	}
	_, err = s.git(ctx, dir, "clean", "-ffdx")
	return err
}

func (s *Store) compileAgent(ctx context.Context, dir string) error {
	_, err := s.compiler.Run(ctx, dir, "compile", "--target", "codex,claude")
	return err
}

func (s *Store) deletionStatus(ctx context.Context, dir string) (*entities.DeletionStatus, error) {
	status := &entities.DeletionStatus{}
	changes, err := s.git(ctx, dir, "status", "--porcelain=v1", "--untracked-files=all")
	if err != nil {
		return nil, err
	}
	status.Dirty = len(changes) > 0
	refs, err := s.git(ctx, dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads", "refs/tags")
	if err != nil {
		return nil, err
	}
	remoteName, remote, err := s.remote(ctx, dir)
	status.NoRemote = remoteName == "" && err == nil
	if err != nil {
		status.RemoteUnavailable, status.Unpushed = true, true
	}
	if !status.NoRemote && !status.RemoteUnavailable {
		if _, err = s.git(ctx, dir, "fetch", "--quiet", "--no-tags", "--no-prune", remoteName); err != nil {
			status.RemoteUnavailable, status.Unpushed = true, true
		}
	}
	var advertised []byte
	if !status.NoRemote && !status.RemoteUnavailable {
		advertised, err = s.git(ctx, dir, "ls-remote", "--heads", "--tags", remoteName)
		if err != nil {
			status.RemoteUnavailable, status.Unpushed = true, true
		} else {
			remoteRefs := map[string]string{}
			for _, line := range strings.Split(string(advertised), "\n") {
				parts := strings.Fields(line)
				if len(parts) == 2 {
					remoteRefs[parts[1]] = parts[0]
				}
			}
			for _, line := range strings.Split(string(refs), "\n") {
				parts := strings.Fields(line)
				if len(parts) != 2 {
					continue
				}
				hash := remoteRefs[parts[0]]
				if hash == parts[1] {
					continue
				}
				if hash == "" || strings.HasPrefix(parts[0], "refs/tags/") {
					status.Unpushed = true
					break
				}
				if _, err = s.git(ctx, dir, "merge-base", "--is-ancestor", parts[1], hash); err != nil {
					status.Unpushed = true
					break
				}
			}
			if head, e := s.git(ctx, dir, "rev-parse", "HEAD"); e == nil {
				found := false
				for _, hash := range remoteRefs {
					if _, e = s.git(ctx, dir, "merge-base", "--is-ancestor", strings.TrimSpace(string(head)), hash); e == nil {
						found = true
						break
					}
				}
				if !found {
					status.Unpushed = true
				}
			}
		}
	}
	// Include file contents so an edit after the confirmation invalidates it.
	diff, err := s.git(ctx, dir, "diff", "HEAD", "--binary")
	if err != nil {
		diff, _ = s.git(ctx, dir, "diff", "--binary")
	}
	untracked, err := s.git(ctx, dir, "ls-files", "--others", "--exclude-standard", "-z")
	if err != nil {
		return nil, err
	}
	digest := sha256.New()
	fmt.Fprintf(digest, "%s\x00%s\x00%s\x00%s\x00%s\x00", dir, remote, refs, advertised, changes)
	digest.Write(diff)
	staged, _ := s.git(ctx, dir, "diff", "--cached", "--binary")
	digest.Write(staged)
	head, _ := s.git(ctx, dir, "rev-parse", "HEAD")
	digest.Write(head)
	branch, _ := s.git(ctx, dir, "symbolic-ref", "-q", "HEAD")
	digest.Write(branch)
	for _, name := range strings.Split(string(untracked), "\x00") {
		if name == "" {
			continue
		}
		file, err := resourceFile(dir, name)
		if err != nil {
			return nil, err
		}
		data, err := os.ReadFile(file)
		if err != nil {
			return nil, err
		}
		fmt.Fprintf(digest, "%s\x00", name)
		digest.Write(data)
	}
	flags, _ := json.Marshal(status)
	digest.Write(flags)
	status.Confirmation = hex.EncodeToString(digest.Sum(nil))
	return status, nil
}

func (s *Store) DeletionStatus(ctx context.Context, id string) (*entities.DeletionStatus, error) {
	if r := s.snapshot.byID[id]; r != nil {
		return nil, r.readOnly()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	dir, _, err := s.find(ctx, id)
	if err != nil {
		return nil, err
	}
	return s.deletionStatus(ctx, dir)
}
