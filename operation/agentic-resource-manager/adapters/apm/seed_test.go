package apm

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"kiao/agentic-resource-manager/core/entities"
)

func TestFrozenInstallUsesSeedForLockedCommitOnly(t *testing.T) {
	t.Setenv("GIT_ALLOW_PROTOCOL", "file")
	seeds := t.TempDir()
	repo := filepath.Join(seeds, "test-package")
	git := func(args ...string) string {
		t.Helper()
		output, err := exec.Command("git", args...).CombinedOutput()
		if err != nil {
			t.Fatalf("%v: %s", err, output)
		}
		return strings.TrimSpace(string(output))
	}
	git("init", "--quiet", repo)
	git("-C", repo, "-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "--allow-empty", "-qm", "Package")
	commit := git("-C", repo, "rev-parse", "HEAD")
	catalogue := `{"resources":[{"name":"test-package","remote":"git@github.com:example/test-package.git"}]}`
	if err := os.WriteFile(filepath.Join(seeds, "catalogue.json"), []byte(catalogue), 0600); err != nil {
		t.Fatal(err)
	}
	source := t.TempDir()
	binary := filepath.Join(source, "apm")
	script := `#!/bin/sh
set -e
git ls-remote https://github.com/example/test-package HEAD
git ls-remote git@github.com:example/test-package.git HEAD
git ls-remote ssh://git@github.com/example/test-package HEAD
`
	if err := os.WriteFile(binary, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	writeLock := func(commit, additionalDependencies string) {
		t.Helper()
		data := fmt.Sprintf("dependencies:\n- repo_url: example/test-package\n  host: github.com\n  resolved_commit: %s\n%s", commit, additionalDependencies)
		if err := os.WriteFile(filepath.Join(source, "apm.lock.yaml"), []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	compiler := Compiler{Binary: binary, GitSeeds: []string{seeds}}
	writeLock(commit, "")
	output, err := compiler.Run(context.Background(), source, "install", "--frozen")
	if err != nil || string(output) != strings.Repeat(commit+"\tHEAD\n", 3) {
		t.Fatalf("frozen install could not fetch the locked object: %q, %v", output, err)
	}
	newer := git("-C", repo, "-c", "user.name=Test", "-c", "user.email=test@localhost",
		"commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "Newer revision")
	git("-C", repo, "update-ref", "refs/remotes/origin/main", newer)
	writeLock(newer, "")
	if env := compiler.installGitEnvironment(t.Context(), source, readLockedDependencies(source), true); len(env) != 0 {
		t.Fatal("frozen install used a seed whose branches and tags do not reach the locked commit")
	}

	missing := strings.Repeat("a", 40)
	writeLock(missing, "")
	env := compiler.installGitEnvironment(t.Context(), source, readLockedDependencies(source), true)
	if len(env) != 0 {
		t.Fatalf("frozen install rewrote the remote for a missing commit")
	}

	writeLock(commit, "- repo_url: example/test-package-other\n  host: github.com\n  resolved_commit: "+missing+"\n")
	env = compiler.installGitEnvironment(t.Context(), source, readLockedDependencies(source), true)
	remote := "https://github.com/example/test-package-other"
	cmd := exec.Command("git", "ls-remote", "--get-url", remote)
	cmd.Env = append(os.Environ(), env...)
	if output, err := cmd.CombinedOutput(); err != nil || strings.TrimSpace(string(output)) != remote {
		t.Fatalf("frozen install rewrote a different dependency: %q, %v", output, err)
	}

	// Managed checkouts need no seed catalogue. Use the configured remote
	// identity, even when the checkout was renamed and has unpublished edits.
	git("-C", repo, "remote", "add", "origin", "https://github.com/example/test-package.git")
	git("-C", repo, "tag", "v1.2.0")
	compiler = Compiler{Binary: binary, RepositoryRoots: []string{seeds}}
	writeLock(commit, "  resolved_ref: v1.2.0\n")
	for _, args := range [][]string{{"install", "--frozen"}, {"install"}} {
		manifest := "dependencies:\n  apm:\n    - git: https://github.com/example/test-package.git\n      ref: v1.2.0\n"
		if err := os.WriteFile(filepath.Join(source, "apm.yml"), []byte(manifest), 0600); err != nil {
			t.Fatal(err)
		}
		output, err := compiler.Run(t.Context(), source, args...)
		if err != nil || string(output) != strings.Repeat(commit+"\tHEAD\n", 3) {
			t.Fatalf("managed checkout did not supply %v: %q, %v", args, output, err)
		}
	}
	if err := os.WriteFile(filepath.Join(source, "apm.yml"), []byte("dependencies:\n  apm:\n    - git: https://github.com/example/test-package.git\n      ref: main\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if env := compiler.installGitEnvironment(t.Context(), source, readLockedDependencies(source), false); len(env) != 0 {
		t.Fatal("an edited draft with a moving branch reused the locked tag")
	}
	t.Setenv("GIT_ALLOW_PROTOCOL", "https")
	if env := compiler.installGitEnvironment(t.Context(), source, readLockedDependencies(source), true); len(env) != 0 {
		t.Fatal("an unusable file transport displaced the repository's declared remote")
	}
	t.Setenv("GIT_ALLOW_PROTOCOL", "file")
	git("-C", repo, "remote", "set-url", "origin", "https://github.com/another/test-package.git")
	if env := compiler.installGitEnvironment(t.Context(), source, readLockedDependencies(source), true); len(env) != 0 {
		t.Fatal("a checkout from a different remote supplied the publication")
	}
}

func TestUnexplainedDownloadChecksTheDeclaredGitRef(t *testing.T) {
	source := t.TempDir()
	mirror := filepath.Join(t.TempDir(), "remote.git")
	if out, err := exec.Command("git", "init", "--bare", "--quiet", mirror).CombinedOutput(); err != nil {
		t.Fatalf("init: %s %v", out, err)
	}
	const remote = "https://git.example.test/team/skill.git"
	t.Setenv("GIT_ALLOW_PROTOCOL", "file")
	t.Setenv("GIT_CONFIG_COUNT", "1")
	t.Setenv("GIT_CONFIG_KEY_0", "url.file://"+mirror+".insteadOf")
	t.Setenv("GIT_CONFIG_VALUE_0", remote)
	if err := os.WriteFile(filepath.Join(source, "apm.yml"), []byte("dependencies:\n  apm:\n    - git: "+remote+"\n      ref: v1.2.0\n"), 0600); err != nil {
		t.Fatal(err)
	}
	binary := filepath.Join(source, "apm")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\necho 'Failed to download dependency team/skill: All transports failed.' >&2\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	_, err := (Compiler{Binary: binary}).Run(t.Context(), source, "install")
	if err == nil || !strings.Contains(err.Error(), `dependency "team/skill" at v1.2.0`) ||
		!strings.Contains(err.Error(), `no branch or tag named "v1.2.0"`) {
		t.Fatalf("expected the result of the independent Git check: %v", err)
	}
}

func TestIncompleteFrozenLockRequiresNewPublication(t *testing.T) {
	output := "[x] --frozen: apm.lock.yaml does not record everything this install deploys.\n" +
		"    - .codex/agents/example.toml is deployed by this install but not recorded in apm.lock.yaml"
	d := installDiagnostic{frozen: true}
	err := d.failure(t.Context(), "APM install", output, errors.New("exit"))
	if !errors.Is(err, entities.ErrInvalid) || !strings.Contains(err.Error(), ".codex/agents/example.toml") ||
		!strings.Contains(err.Error(), "publish a new agent version") {
		t.Fatalf("expected a permanent lock diagnostic with the affected file: %v", err)
	}
	if errors.Is(err, entities.ErrAPMMissingLockedFiles) {
		t.Fatal("an unrecorded file is not a missing locked file")
	}
}

func TestFrozenInstallIdentifiesMissingLockedFiles(t *testing.T) {
	output := "[x] --frozen: files recorded in apm.lock.yaml are missing from disk.\n" +
		"    - .claude/rules/coding-prose.md is recorded in apm.lock.yaml but missing"
	err := (installDiagnostic{frozen: true}).failure(t.Context(), "APM install", output, errors.New("exit"))
	if !errors.Is(err, entities.ErrAPMMissingLockedFiles) || !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("expected a missing locked file diagnostic: %v", err)
	}
}

func TestIncompatibleManagerAPMCanRetrySamePackage(t *testing.T) {
	for _, tc := range []struct {
		output, want string
		frozen       bool
	}{
		{"[x] --frozen could not read apm.lock.yaml: Unsupported lockfile version '4'; supported versions: 1, 2, 3", "lockfile format 4", true},
		{"Error: No such option '--no-frozen'. Did you mean '--frozen'?", "does not support --no-frozen", false},
	} {
		err := (installDiagnostic{frozen: tc.frozen}).failure(t.Context(), "APM install", tc.output, errors.New("exit"))
		if errors.Is(err, entities.ErrInvalid) || !strings.Contains(err.Error(), tc.want) ||
			!strings.Contains(err.Error(), "KIAO_APM_BINARY") || !strings.Contains(err.Error(), "retry") {
			t.Fatalf("expected a retryable manager diagnostic: %v", err)
		}
	}
}

func TestEditableInstallResolvesSubpackagesAndPinnedTransitiveDependencies(t *testing.T) {
	t.Setenv("GIT_ALLOW_PROTOCOL", "file")
	root, project := t.TempDir(), t.TempDir()
	git := func(repo string, args ...string) string {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", repo, "-c", "user.name=Test", "-c", "user.email=test@localhost"}, args...)...)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %s %v", args, out, err)
		}
		return strings.TrimSpace(string(out))
	}
	manifest := func(dir, name, ref string) {
		t.Helper()
		content := fmt.Sprintf("dependencies:\n  apm:\n    - git: https://example.test/org/%s.git\n      ref: %s\n", name, ref)
		if err := os.WriteFile(filepath.Join(dir, "apm.yml"), []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	initRepo := func(name string) string {
		t.Helper()
		dir := filepath.Join(root, name)
		if err := os.Mkdir(dir, 0700); err != nil {
			t.Fatal(err)
		}
		git(dir, "init", "-q", "-b", "main")
		git(dir, "remote", "add", "origin", "https://example.test/org/"+name+".git")
		return dir
	}
	child, parent := initRepo("skill"), initRepo("agent")
	git(child, "commit", "--allow-empty", "-qm", "release")
	git(child, "tag", "v1")
	manifest(parent, "skill", "v1")
	git(parent, "add", "apm.yml")
	git(parent, "commit", "-qm", "release")
	git(parent, "tag", "v2")
	p, c := git(parent, "rev-parse", "HEAD"), git(child, "rev-parse", "HEAD")
	locked := []lockedDependency{
		{Host: "example.test", Repo: "org/agent", Ref: "v2", Commit: p},
		{Host: "example.test", Repo: "org/agent", Ref: p, Commit: p, Virtual: true, Parent: "org/agent"},
		{Host: "example.test", Repo: "org/skill", Ref: "v1", Commit: c, Parent: "org/agent"},
	}
	manifest(project, "agent", "v2")
	manifest(parent, "skill", "main") // The release still requests v1.
	env := func() string {
		return strings.Join((Compiler{RepositoryRoots: []string{root}}).installGitEnvironment(t.Context(), project, locked, false), "\n")
	}
	got := env()
	if !strings.Contains(got, "https://example.test/org/agent.git") || !strings.Contains(got, "https://example.test/org/skill.git") {
		t.Fatalf("lost a verified parent or transitive pin: %s", got)
	}
	git(parent, "commit", "-qam", "follow child branch")
	git(parent, "tag", "v3")
	next := git(parent, "rev-parse", "HEAD")
	locked[0].Commit, locked[0].Ref = next, "v3"
	locked[1].Commit, locked[1].Ref = next, next
	manifest(project, "agent", "v3")
	if got := env(); !strings.Contains(got, "https://example.test/org/agent.git") || strings.Contains(got, "https://example.test/org/skill.git") {
		t.Fatalf("a stale transitive lock displaced a branch: %s", got)
	}
	manifest(project, "agent", "main")
	if got := env(); got != "" {
		t.Fatalf("a stale lock displaced the root branch: %s", got)
	}
}
