package filesystem

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"kiao/agentic-resource-manager/adapters/apm"
	"kiao/agentic-resource-manager/adapters/cache"
	"kiao/agentic-resource-manager/core/entities"
)

func TestAgentReleaseChecksCleanDeploymentBeforeUpdatingRefs(t *testing.T) {
	s, agent := fixture(t)
	project := filepath.Join(s.AgentRoot, agent.Repository)
	const stamp = "release-stamp.txt"
	writeDependencyFixture(t, project, ".gitattributes", stamp+" export-subst\n")
	writeDependencyFixture(t, project, stamp, "$Format:%H$\n")
	const workspaceLock = "lockfile_version: 4\ndependencies: []\n"
	const deploymentLock = workspaceLock + "local_deployed_files: [.claude/rules/coding-prose.md]\n"
	var resolutionRoot, archivedCommit string
	replayFailure := errors.New("frozen installation failed")
	var replayError error = replayFailure
	s.compiler = commandFunc(func(_ context.Context, source string, args ...string) ([]byte, error) {
		root := slices.Index(args, "--root")
		switch {
		case args[0] == "compile":
			writeDependencyFixture(t, source, "AGENTS.md", "Coding guidance\n")
		case root < 0:
			writeDependencyFixture(t, source, "apm.lock.yaml", workspaceLock)
		case slices.Contains(args, "--frozen"):
			deployment := args[root+1]
			if deployment == resolutionRoot || readDependencyFixture(t, deployment, "apm.lock.yaml") != deploymentLock {
				t.Fatal("replay must use the clean deployment lock in a second directory")
			}
			requireDependencyFileAbsent(t, deployment, "AGENTS.md")
			archivedCommit = strings.TrimSpace(readDependencyFixture(t, source, stamp))
			if !commitID.MatchString(archivedCommit) {
				t.Fatalf("replay did not archive the candidate Git commit: %s", archivedCommit)
			}
			return nil, replayError
		default:
			resolutionRoot = args[root+1]
			if readDependencyFixture(t, resolutionRoot, "apm.lock.yaml") != workspaceLock {
				t.Fatal("deployment resolution lost the workspace dependency pins")
			}
			requireDependencyFileAbsent(t, resolutionRoot, "AGENTS.md")
			writeDependencyFixture(t, resolutionRoot, "apm.lock.yaml", deploymentLock)
		}
		return nil, nil
	})
	publish := func() (*entities.Agent, error) {
		return s.PublishAgent(t.Context(), agent.ID, nil, time.Now(), "owner", "", entities.BumpMinor)
	}
	if _, err := publish(); !errors.Is(err, replayFailure) {
		t.Fatalf("release must report the verification failure: %v", err)
	}
	if refs, err := s.git(t.Context(), project, "for-each-ref"); err != nil || len(refs) != 0 {
		t.Fatalf("failed replay changed refs: %s %v", refs, err)
	}
	requireDependencyFileAbsent(t, project, "apm.lock.yaml")
	if got := readDependencyFixture(t, project, stamp); got != "$Format:%H$\n" {
		t.Fatalf("failed replay changed the draft: %q", got)
	}
	replayError = nil
	released, err := publish()
	if err != nil {
		t.Fatal(err)
	}
	if released.Published.Commit != archivedCommit || readDependencyFixture(t, project, "apm.lock.yaml") != deploymentLock {
		t.Fatal("the release differs from the verified commit or its deployment lock")
	}
}

type deploymentCompiler struct {
	t *testing.T
}

func (c deploymentCompiler) Run(_ context.Context, source string, args ...string) ([]byte, error) {
	c.t.Helper()
	if len(args) != 5 || strings.Join(args[:4], " ") != "install --frozen --trust-transitive-mcp --root" {
		c.t.Fatalf("deployment command: %v", args)
	}
	definition, err := os.ReadFile(filepath.Join(source, definitionFile(source)))
	if err != nil || !strings.Contains(string(definition), "First instructions") {
		c.t.Fatalf("deployment did not use the published source: %s %v", definition, err)
	}
	for name, content := range map[string]string{
		".apm-local/installation":                   "per-installation identity\n",
		".agents/skills/proof/SKILL.md":             "---\ndescription: Proof skill\n---\nPublished skill\n",
		".mcp.json":                                 `{"mcpServers":{"proof":{"command":"kiao-mcp-proof"}}}`,
		"apm_modules/host/proof/apm.yml":            "name: mcp-proof\n",
		"apm_modules/host/proof/runtime/server.mjs": "console.log('published runtime')\n",
		"apm_modules/host/proof/.git/config":        "server credentials stay here\n",
	} {
		file := filepath.Join(args[len(args)-1], filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
			return nil, err
		}
		if err := os.WriteFile(file, []byte(content), 0600); err != nil {
			return nil, err
		}
	}
	return nil, nil
}

func TestPackageDeliversCachedDeploymentFromPublishedCommit(t *testing.T) {
	s, a := fixture(t)
	ctx := context.Background()
	published, err := s.PublishAgent(ctx, a.ID, nil, time.Now(), "owner", "", "")
	if err != nil {
		t.Fatal(err)
	}
	instructions := "Unpublished instructions"
	if _, err = s.PatchAgent(ctx, a.ID, entities.AgentPatch{Instructions: &instructions}, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	s.cache = cache.Directory{Root: t.TempDir()}
	s.compiler = apm.Compiler{Binary: "/missing/apm"}
	if _, err = s.AgentPackage(ctx, a.ID, published.Published.Commit); err == nil {
		t.Fatal("missing APM unexpectedly prepared a package")
	}
	s = New(s.AgentRoot, s.gitController, deploymentCompiler{t: t}, s.cache)
	versions, err := s.AgentVersions(ctx, a.ID)
	if err != nil || len(versions) != 1 || versions[0].PackageCached || versions[0].PackageProblem == nil || !versions[0].PackageProblem.Recorded ||
		!strings.Contains(versions[0].PackageProblem.Message, "APM could not start") {
		t.Fatalf("catalogue lost the publication's failure after restart: %+v, %v", versions, err)
	}
	if err := s.ClearPackageProblem(ctx, a.ID, published.Published.Commit); err != nil {
		t.Fatal(err)
	}
	s = New(s.AgentRoot, s.gitController, apm.Compiler{Binary: "/missing/apm"}, s.cache)
	if versions, err := s.AgentVersions(ctx, a.ID); err != nil || versions[0].PackageProblem != nil || versions[0].PackageCached {
		t.Fatalf("clearing a failure did not persist across restart: %+v, %v", versions, err)
	}
	if _, err = s.AgentPackage(ctx, a.ID, published.Published.Commit); err == nil {
		t.Fatal("clearing the failure unexpectedly prepared the package")
	}
	if versions, err := s.AgentVersions(ctx, a.ID); err != nil || versions[0].PackageProblem == nil || !versions[0].PackageProblem.Recorded {
		t.Fatalf("a new failure was not recorded: %+v, %v", versions, err)
	}
	s.compiler = deploymentCompiler{t: t}
	bundle, err := s.AgentPackage(ctx, a.ID, published.Published.Commit)
	if err != nil {
		t.Fatal(err)
	}
	if bundle.Format != entities.AgentPackageFormat || bundle.Project != "deployment" || len(bundle.Files["deployment/.agents/skills/proof/SKILL.md"]) == 0 || len(bundle.Files["deployment/.mcp.json"]) == 0 {
		t.Fatalf("incomplete deployment: %+v", bundle)
	}
	for name := range bundle.Files {
		if !strings.HasPrefix(name, "deployment/") || strings.HasPrefix(name, "deployment/.apm-local/") || strings.Contains(name, "/.git/") || strings.HasSuffix(name, "/agent.json") {
			t.Fatalf("delivered source or installation metadata: %s", name)
		}
	}
	fresh := New(s.AgentRoot, s.gitController, apm.Compiler{Binary: "/missing/apm"}, s.cache)
	if versions, err := fresh.AgentVersions(ctx, a.ID); err != nil || versions[0].PackageProblem != nil || !versions[0].PackageCached {
		t.Fatalf("a repaired version did not report a prepared package: %+v, %v", versions, err)
	}
	again, err := fresh.AgentPackage(ctx, a.ID, published.Published.Commit)
	if err != nil || len(again.Files) != len(bundle.Files) {
		t.Fatalf("prepared package was not cached: %+v %v", again, err)
	}
}
