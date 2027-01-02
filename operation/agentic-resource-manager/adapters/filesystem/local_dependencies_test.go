package filesystem

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"kiao/agentic-resource-manager/adapters/gitcli"
	"kiao/agentic-resource-manager/core/entities"
)

type commandFunc func(context.Context, string, ...string) ([]byte, error)

func (run commandFunc) Run(ctx context.Context, dir string, args ...string) ([]byte, error) {
	return run(ctx, dir, args...)
}

func writeDependencyFixture(t *testing.T, dir, name, content string) {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0644); err != nil {
		t.Fatal(err)
	}
}

func readDependencyFixture(t *testing.T, dir, name string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func requireDependencyFileAbsent(t *testing.T, dir, name string) {
	t.Helper()
	if _, err := os.Stat(filepath.Join(dir, name)); !os.IsNotExist(err) {
		t.Fatalf("%s: want absent, got %v", name, err)
	}
}

func TestReleaseClearsLockedClaudeRuleAndKeepsAuthoredRule(t *testing.T) {
	s, agent := fixture(t)
	dir := filepath.Join(s.AgentRoot, agent.Repository)
	const generated = ".claude/rules/dependency.md"
	const authored = ".claude/rules/project.md"
	writeDependencyFixture(t, dir, generated, "installed rule")
	writeDependencyFixture(t, dir, authored, "authored rule")
	lock := fmt.Sprintf("dependencies:\n- deployed_file_hashes:\n    %s: sha256:%x\n", generated, sha256.Sum256([]byte("installed rule")))
	writeDependencyFixture(t, dir, "apm.lock.yaml", lock)
	if _, err := s.git(t.Context(), dir, "add", generated, authored); err != nil {
		t.Fatal(err)
	}
	if err := s.clearReleaseProjections(t.Context(), dir); err != nil {
		t.Fatal(err)
	}
	requireDependencyFileAbsent(t, dir, generated)
	if content := readDependencyFixture(t, dir, authored); content != "authored rule" {
		t.Fatalf("release changed the authored rule: %q", content)
	}
}

func TestFailedDependencyInstallRestoresDraftProjections(t *testing.T) {
	s, agent := fixture(t)
	dir := filepath.Join(s.AgentRoot, agent.Repository)
	const file = ".agents/skills/example/SKILL.md"
	const original = "installed skill\n"
	writeDependencyFixture(t, dir, file, original)
	const definition = ".codex/agents/example.toml"
	const rendered = "name = \"example\"\n"
	writeDependencyFixture(t, dir, definition, rendered)
	lock := fmt.Sprintf("dependencies:\n- deployed_file_hashes:\n    %s: sha256:%x\n", file, sha256.Sum256([]byte(original)))
	lock += fmt.Sprintf("local_deployed_file_hashes:\n  %s: sha256:%x\n", definition, sha256.Sum256([]byte(rendered)))
	writeDependencyFixture(t, dir, "apm.lock.yaml", lock)
	failed := errors.New("cannot reach Git")
	s.compiler = commandFunc(func(_ context.Context, project string, _ ...string) ([]byte, error) {
		requireDependencyFileAbsent(t, project, file)
		requireDependencyFileAbsent(t, project, definition)
		return nil, failed
	})
	install := func() error { return s.ResourceOperation(t.Context(), agent.Repository, "install", "", "", "") }
	if err := install(); !errors.Is(err, failed) || readDependencyFixture(t, dir, file) != original {
		t.Fatalf("failed install lost the original projection or diagnostic: %v", err)
	}
	if restored := readDependencyFixture(t, dir, definition); restored != rendered {
		t.Fatalf("failed install changed the rendered agent: %q", restored)
	}
	if backups, err := filepath.Glob(filepath.Join(dir, ".git", ".kiao-install-*")); err != nil || len(backups) != 0 {
		t.Fatalf("unexpected backups after restoration: %v %v", backups, err)
	}
	writeDependencyFixture(t, dir, file, "edited")
	if err := install(); !errors.Is(err, entities.ErrConflict) || readDependencyFixture(t, dir, file) != "edited" {
		t.Fatalf("an edited skill must survive the retry: %v", err)
	}
	writeDependencyFixture(t, dir, file, original)
	writeDependencyFixture(t, dir, definition, "edited agent")
	if err := install(); !errors.Is(err, entities.ErrConflict) || readDependencyFixture(t, dir, definition) != "edited agent" {
		t.Fatalf("an edited agent must survive the retry: %v", err)
	}
}

func TestPublicationLocksLocalDependencies(t *testing.T) {
	for _, caller := range []string{"agent", "resource"} {
		t.Run(caller, func(t *testing.T) {
			ctx := context.Background()
			s, agent := fixture(t)
			name, version := agent.Repository, "0.0.0"
			publish := func() error {
				_, err := s.PublishAgent(ctx, agent.ID, nil, time.Now(), "owner", "", entities.BumpMinor)
				return err
			}
			var bareRemote string
			if caller == "agent" {
				if err := s.ResourceOperation(ctx, name, "publish", "", "", entities.BumpMinor); !errors.Is(err, entities.ErrInvalid) {
					t.Fatalf("resource operation on an agent: %v", err)
				}
			} else {
				name, version = "skill-main", "1.0.0"
				initTestSkill(t, s, filepath.Join(s.AgentRoot, name))
				bareRemote = filepath.Join(t.TempDir(), "resource.git")
				publish = func() error {
					return s.ResourceOperation(ctx, name, "publish", "Release fixture", "", entities.BumpMinor)
				}
			}
			draft := filepath.Join(s.AgentRoot, name)
			git := func(dir string, args ...string) string {
				t.Helper()
				data, err := s.git(ctx, dir, args...)
				if err != nil {
					t.Fatal(err)
				}
				return string(data)
			}
			if bareRemote != "" {
				git(draft, "init", "--bare", "-b", "main", bareRemote)
				git(draft, "remote", "add", "origin", bareRemote)
			}

			sourceA := filepath.Join(s.AgentRoot, "skill-a")
			sourceZ := filepath.Join(s.AgentRoot, "skill-z")
			sourceRemote := filepath.Join(s.AgentRoot, "skill-remote")
			for _, dir := range []string{sourceA, sourceZ, sourceRemote} {
				initTestSkill(t, s, dir)
				writeDependencyFixture(t, dir, "SKILL.md", "# "+filepath.Base(dir)+"\n")
			}
			// The captured project's dependency initially uses the spelling relative to its source clone.
			transitiveDraft := "name: skill-z\nversion: 1.0.0\ndependencies:\n  apm:\n    - ../skill-a\n"
			writeDependencyFixture(t, sourceZ, manifestFile, transitiveDraft)
			for _, dir := range []string{sourceA, sourceZ, sourceRemote} {
				git(dir, "add", "--all")
				git(dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", "commit", "-m", "Update dependency")
			}
			const remoteURL = "git@example.com:org/skill-remote.git"
			git(sourceRemote, "remote", "add", "upstream", remoteURL)
			revA, revZ := git(sourceA, "rev-parse", "HEAD"), git(sourceZ, "rev-parse", "HEAD")

			draftManifest := fmt.Sprintf(`name: %s
version: %s
dependencies:
  apm:
    - path: internal
    - git: owner/other
      path: ./subproject
    - path: ./.apm/resources/skill-remote
      ref: v2.0.0
    - ./.apm/resources/skill-kept/subproject
    - ../skill-z
    - path: ../skill-a
      ref: local
`, name, version)
			writeDependencyFixture(t, draft, manifestFile, draftManifest)
			git(draft, "add", manifestFile)
			draftManifest += "# Unstaged draft edit\n"
			writeDependencyFixture(t, draft, manifestFile, draftManifest)
			const lockName = "kiao.lock.json"
			const draftLock = `{"resources":[{"name":"skill-obsolete","commit":"old"},{"name":"skill-remote","commit":"old"},{"name":"skill-kept","commit":"kept"},{"name":"skill-a","commit":"old"}]}
`
			writeDependencyFixture(t, draft, lockName, draftLock)
			const captured = ".apm/resources/"
			for _, dep := range []string{"skill-obsolete", "skill-remote", "skill-a"} {
				writeDependencyFixture(t, draft, captured+dep+"/old.txt", "old\n")
			}
			const internalManifest = "name: internal\nversion: 1.0.0\n"
			writeDependencyFixture(t, draft, "internal/"+manifestFile, internalManifest)
			const keptManifest = captured + "skill-kept/subproject/" + manifestFile
			writeDependencyFixture(t, draft, keptManifest, internalManifest)
			refs := git(draft, "for-each-ref")
			index := readDependencyFixture(t, draft, ".git/index")
			requireDraft := func() {
				t.Helper()
				for file, want := range map[string]string{manifestFile: draftManifest, lockName: draftLock, ".git/index": index} {
					if got := readDependencyFixture(t, draft, file); got != want {
						t.Fatalf("preparation changed the draft's %s", file)
					}
				}
				for _, dep := range []string{"skill-obsolete", "skill-remote", "skill-a"} {
					if got := readDependencyFixture(t, draft, captured+dep+"/old.txt"); got != "old\n" {
						t.Fatalf("preparation changed the draft copy of %s", dep)
					}
				}
				requireDependencyFileAbsent(t, draft, captured+"skill-z")
				requireDependencyFileAbsent(t, draft, "apm.lock.yaml")
			}

			var operations []string
			gitController := s.gitController
			s.gitController = commandFunc(func(ctx context.Context, dir string, args ...string) ([]byte, error) {
				if args[0] == "archive" {
					operations = append(operations, "archive "+filepath.Base(dir))
				}
				return gitController.Run(ctx, dir, args...)
			})
			wantVersion := strings.Split(version, ".")[0] + ".1.0"
			wantManifest := fmt.Sprintf(`dependencies:
    apm:
        - path: ./internal
        - git: owner/other
          path: ./subproject
        - git: %s
          ref: v2.0.0
        - ./.apm/resources/skill-kept/subproject
        - path: ./.apm/resources/skill-z
        - path: ./.apm/resources/skill-a
          ref: local
name: %s
version: %s
`, remoteURL, name, wantVersion)
			wantLock := fmt.Sprintf(`{
  "resources": [
    {
      "name": "skill-a",
      "commit": "%s"
    },
    {
      "name": "skill-kept",
      "commit": "kept"
    },
    {
      "name": "skill-z",
      "commit": "%s"
    }
  ]
}
`, strings.TrimSpace(revA), strings.TrimSpace(revZ))
			const wantTransitive = `dependencies:
    apm:
        - path: ../skill-a
name: skill-z
version: 1.0.0
`
			requirePrepared := func(dir string) {
				t.Helper()
				for file, want := range map[string]string{
					manifestFile: wantManifest, lockName: wantLock, keptManifest: internalManifest,
					"internal/" + manifestFile:           internalManifest,
					captured + "skill-z/" + manifestFile: wantTransitive,
					captured + "skill-z/SKILL.md":        "# skill-z\n",
					captured + "skill-a/SKILL.md":        "# skill-a\n",
				} {
					if got := readDependencyFixture(t, dir, file); got != want {
						t.Fatalf("%s =\n%s\nwant:\n%s", file, got, want)
					}
				}
				for _, path := range []string{"skill-obsolete", "skill-remote", "skill-a/old.txt", "skill-a/.git", "skill-z/.git"} {
					requireDependencyFileAbsent(t, dir, captured+path)
				}
			}
			s.compiler = commandFunc(func(_ context.Context, dir string, args ...string) ([]byte, error) {
				recorded := slices.Clone(args)
				if root := slices.Index(recorded, "--root"); root >= 0 {
					recorded[root+1] = "<deployment>"
				}
				operations = append(operations, strings.Join(recorded, " "))
				if dir == draft {
					t.Fatal("APM ran in the draft")
				}
				requireDraft()
				requirePrepared(dir)
				if args[0] == "install" {
					writeDependencyFixture(t, dir, "apm.lock.yaml", "lockfile_version: 1\n")
				}
				return nil, nil
			})

			writeDependencyFixture(t, sourceA, "dirty.txt", "uncommitted\n")
			if err := publish(); !errors.Is(err, entities.ErrConflict) || !strings.Contains(err.Error(), "resource skill-a has uncommitted changes") {
				t.Fatalf("publishing with a dirty transitive dependency: %v", err)
			}
			requireDraft()
			if got := git(draft, "for-each-ref"); got != refs {
				t.Fatalf("failed publication changed refs: %s", got)
			}
			if !slices.Equal(operations, []string{"archive skill-z"}) {
				t.Fatalf("operations on failure: %v", operations)
			}
			if err := os.Remove(filepath.Join(sourceA, "dirty.txt")); err != nil {
				t.Fatal(err)
			}

			operations = nil
			if err := publish(); err != nil {
				t.Fatal(err)
			}
			wantOperations := []string{"archive skill-z", "archive skill-a", "install --trust-transitive-mcp"}
			if caller == "agent" {
				wantOperations = append(wantOperations, "compile --target codex,claude",
					"install --trust-transitive-mcp --root <deployment>", "archive "+name,
					"install --frozen --trust-transitive-mcp --root <deployment>")
			}
			if !slices.Equal(operations, wantOperations) {
				t.Fatalf("operations = %v, want %v", operations, wantOperations)
			}
			requirePrepared(draft)
			tag := "v" + wantVersion
			for file, want := range map[string]string{manifestFile: wantManifest, lockName: wantLock, captured + "skill-z/" + manifestFile: wantTransitive} {
				if got := git(draft, "show", tag+":"+file); got != want {
					t.Fatalf("published %s =\n%s\nwant:\n%s", file, got, want)
				}
			}
			if git(draft, "rev-parse", tag+"^{commit}") != git(draft, "rev-parse", "HEAD") {
				t.Fatal("tag does not point to the release commit")
			}
			if bareRemote != "" && git(bareRemote, "for-each-ref") != "" {
				t.Fatal("resource publication pushed refs")
			}
			if got := readDependencyFixture(t, sourceZ, manifestFile); got != transitiveDraft {
				t.Fatalf("source clone changed: %s", got)
			}
		})
	}
}

func TestResolveLocalDependency(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	prepared := filepath.Join(t.TempDir(), "source")
	draft := filepath.Join(root, "draft")
	s := New(root, gitcli.Controller{}, nil, nil)
	sibling := filepath.Join(root, "skill-sibling")
	initTestSkill(t, s, sibling)
	const gitURL = "git@example.com:org/skill-remote.git"
	for name, url := range map[string]string{
		"skill-remote":  gitURL,
		"skill-invalid": "https://user@example.com/org/skill-invalid.git",
	} {
		source := filepath.Join(root, name)
		initTestSkill(t, s, source)
		if _, err := s.git(ctx, source, "remote", "add", "upstream", url); err != nil {
			t.Fatal(err)
		}
	}

	projectPaths := localDependencyPaths{
		preparedProject: prepared,
		draftProject:    draft,
		preparedOwner:   prepared,
		originOwner:     draft,
	}
	internalPaths := projectPaths
	internalPaths.preparedOwner = filepath.Join(prepared, "internal")
	internalPaths.originOwner = internalPaths.preparedOwner
	capturedPaths := projectPaths
	capturedPaths.preparedOwner = filepath.Join(prepared, ".apm", "resources", "skill-parent")
	capturedPaths.originOwner = filepath.Join(root, "skill-parent")
	captureSibling := localDependencyResolution{
		kind: localDependencyCapture, directory: sibling, resourceName: "skill-sibling",
	}

	for _, tc := range []struct {
		name      string
		paths     localDependencyPaths
		reference string
		want      localDependencyResolution
		wantErr   error
	}{
		{
			name: "internal directory in prepared project", paths: projectPaths, reference: "internal",
			want: localDependencyResolution{kind: localDependencyInternal, directory: internalPaths.preparedOwner},
		},
		{
			name: "sibling of an internal dependency stays in the prepared project", paths: internalPaths, reference: "../skill-sibling",
			want: localDependencyResolution{kind: localDependencyInternal, directory: filepath.Join(prepared, "skill-sibling")},
		},
		{
			name: "external reference from an internal dependency is relative to the draft", paths: internalPaths,
			reference: "../../skill-sibling", want: captureSibling,
		},
		{
			name: "external reference from the root is relative to the draft", paths: projectPaths,
			reference: "../skill-sibling", want: captureSibling,
		},
		{
			name: "external reference from a capture is relative to its source clone", paths: capturedPaths,
			reference: "../skill-sibling", want: captureSibling,
		},
		{
			name: "child of a capture stays in the prepared project", paths: capturedPaths, reference: "./child",
			want: localDependencyResolution{
				kind: localDependencyInternal, directory: filepath.Join(capturedPaths.preparedOwner, "child"), resourceName: "skill-parent",
			},
		},
		{
			name: "existing capture without its source clone", paths: projectPaths, reference: "./.apm/resources/skill-offline",
			want: localDependencyResolution{
				kind: localDependencyInternal, directory: filepath.Join(prepared, ".apm", "resources", "skill-offline"), resourceName: "skill-offline",
			},
		},
		{
			name: "existing capture with a remote source", paths: projectPaths, reference: "./.apm/resources/skill-remote",
			want: localDependencyResolution{kind: localDependencyGit, gitURL: gitURL},
		},
		{
			name: "external source with a remote", paths: projectPaths, reference: "../skill-remote",
			want: localDependencyResolution{kind: localDependencyGit, gitURL: gitURL},
		},
		{
			name: "unknown external resource", paths: projectPaths, reference: "../unknown", wantErr: entities.ErrNotFound,
		},
		{
			name: "external path differs from configured clone", paths: projectPaths, reference: "../other/skill-sibling", wantErr: entities.ErrInvalid,
		},
		{
			name: "remote URL with credentials", paths: projectPaths, reference: "../skill-invalid", wantErr: entities.ErrInvalid,
		},
		{
			name: "absolute path", paths: projectPaths, reference: sibling, wantErr: entities.ErrInvalid,
		},
		{
			name: "home relative path", paths: projectPaths, reference: "~/skill-sibling", wantErr: entities.ErrInvalid,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := s.resolveLocalDependency(ctx, tc.paths, tc.reference)
			if !errors.Is(err, tc.wantErr) || got != tc.want {
				t.Fatalf("resolve %q = %+v, %v; want %+v, %v", tc.reference, got, err, tc.want, tc.wantErr)
			}
		})
	}
}
