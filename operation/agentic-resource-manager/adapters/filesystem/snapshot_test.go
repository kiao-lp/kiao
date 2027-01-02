package filesystem

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"kiao/agentic-resource-manager/core/entities"
)

func snapshotFixture(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	writeDependencyFixture(t, root, "catalogue.json", fmt.Sprintf(`{
        "commit": "%s", "publishedAt": "2026-12-25T09:00:00Z", "resources": [
        {"name":"agent-reader","kind":"agent","id":"reader","path":"tools/nested/review","version":"1.0.0"},
        {"name":"agent-writer","kind":"agent","id":"writer","path":"tools/nested/write","version":"1.0.0"},
        {"name":"skill-style","kind":"skill","path":"tools/shared/style","version":"1.0.0"}]}`, strings.Repeat("a", 40)))
	for id, path := range map[string]string{"reader": "review", "writer": "write"} {
		dir := filepath.Join(root, "sources/tools/nested", path)
		writeDependencyFixture(t, dir, "agent.json", fmt.Sprintf(`{"id":%q,"name":%q,"harnesses":["codex"]}`, id, id))
		writeDependencyFixture(t, dir, ".apm/agents/persona.agent.md", "---\ndescription: "+id+"\n---\nInstructions")
		writeDependencyFixture(t, dir, ".apm/instructions/style.instructions.md", "Rules for "+id)
		writeDependencyFixture(t, dir, "apm.yml", "name: "+id+"\nversion: 1.0.0\ndependencies:\n  apm:\n    - path: ../../shared/style\n    - path: ./.apm/resources/internal\n")
		lock := "dependencies:\n- source: local\n  local_path: ../../shared/style\n"
		writeDependencyFixture(t, dir, "apm.lock.yaml", lock)
		deployment := filepath.Join(root, "packages/agent-"+id+"/deployment")
		writeDependencyFixture(t, deployment, "apm.lock.yaml", lock)
		writeDependencyFixture(t, deployment, "content", id)
	}
	writeDependencyFixture(t, root, "sources/tools/shared/style/apm.yml", "name: style\nversion: 1.0.0\n")
	writeDependencyFixture(t, root, "sources/tools/shared/style/SKILL.md", "Style")
	return root
}

func TestSnapshotServesAgentsByIdentityAndCommit(t *testing.T) {
	root := snapshotFixture(t)
	s := New(t.TempDir(), nil, nil, nil)
	// Existing checkouts must neither shadow the packaged agent nor be updated.
	writeDependencyFixture(t, s.AgentRoot, "agent-reader/.git/HEAD", "legacy")
	writeDependencyFixture(t, s.AgentRoot, "agent-reader/agent.json", "old contents")
	writeDependencyFixture(t, s.AgentRoot, "agent-previous/.git/HEAD", "legacy")
	writeDependencyFixture(t, s.AgentRoot, "agent-previous/agent.json", `{"id":"writer","name":"old writer","harnesses":["codex"]}`)
	if err := s.LoadSnapshot(root); err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	agents, err := s.ListAgents(ctx)
	if err != nil || len(agents) != 2 {
		t.Fatalf("%+v %v", agents, err)
	}
	all, err := s.ListResources(ctx)
	if err != nil || len(all) != 3 {
		t.Fatalf("%+v %v", all, err)
	}
	for _, id := range []string{"reader", "writer"} {
		a, err := s.FindAgent(ctx, id)
		if err != nil || a.Published == nil || a.Project != "agent-"+id || a.HasUnpublishedChanges || a.Instructions != "Instructions" {
			t.Fatalf("%+v %v", a, err)
		}
		versions, err := s.AgentVersions(ctx, id)
		if err != nil || len(versions) != 1 || versions[0].Version != "1.0.0" || versions[0].Commit != strings.Repeat("a", 40) || versions[0].Tag != "" || versions[0].Path != a.Path || versions[0].LockDigest == "" {
			t.Fatalf("%+v %v", versions, err)
		}
		pkg, err := s.AgentPackage(ctx, id, versions[0].Commit)
		if err != nil || string(pkg.Files["deployment/content"]) != id {
			t.Fatalf("%+v %v", pkg, err)
		}
		if string(pkg.Files["deployment/.apm/instructions/style.instructions.md"]) != "Rules for "+id {
			t.Fatalf("wrong local instructions for %s at shared commit", id)
		}
		if _, err = s.AgentPackage(ctx, id, strings.Repeat("b", 40)); !errors.Is(err, entities.ErrNotFound) {
			t.Fatal(err)
		}
		linked, err := s.ListManagedDependencies(ctx, a.Project)
		if err != nil || len(linked) != 1 || linked[0].Name != "skill-style" || linked[0].Editable {
			t.Fatalf("%+v %v", linked, err)
		}
		skills, err := s.ListAgentDependencies(ctx, id, entities.AgentSkill)
		if err != nil || len(skills) != 1 || !skills[0].Linked || skills[0].Path != "tools/shared/style" {
			t.Fatalf("%+v %v", skills, err)
		}
	}
	skill, err := s.FindResource(ctx, "skill-style")
	if err != nil || skill.Path != "tools/shared/style" || skill.PublishedVersion != "1.0.0" {
		t.Fatalf("%+v %v", skill, err)
	}
	file, err := s.ReadResourceFile(ctx, "skill-style", "SKILL.md")
	if err != nil || file.Content != "Style" {
		t.Fatalf("%+v %v", file, err)
	}
	if _, err := s.FindResource(ctx, "agent-previous"); !errors.Is(err, entities.ErrNotFound) {
		t.Fatal(err)
	}
	if _, err := s.PatchAgent(ctx, "reader", entities.AgentPatch{}, nil, "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatal(err)
	}
	if _, err := s.DraftAgentPackage(ctx, "reader"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatal(err)
	}
	if err := s.DeleteAgent(ctx, "reader", "", "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatal(err)
	}
	if err := s.WriteResourceFile(ctx, "skill-style", *file); !errors.Is(err, entities.ErrInvalid) {
		t.Fatal(err)
	}
	for _, op := range []string{"install", "publish", "pull", "push"} {
		if err := s.ResourceOperation(ctx, "agent-reader", op, "", "", ""); !errors.Is(err, entities.ErrInvalid) {
			t.Fatal(op, err)
		}
	}
	if got := readDependencyFixture(t, s.AgentRoot, "agent-reader/agent.json"); got != "old contents" {
		t.Fatal(got)
	}
}

func TestRejectInvalidSnapshotAsAUnit(t *testing.T) {
	for _, change := range [][2]string{
		{"tools/shared/style", "../style"}, {"tools/shared/style", "/absolute"},
		{"tools/shared/style", "tools/nested/review"}, {"agent-reader", "agent-writer"},
		{"1.0.0", "2.0.0"}, {`"id":"writer"`, `"id":"reader"`},
	} {
		root := snapshotFixture(t)
		data := readDependencyFixture(t, root, "catalogue.json")
		writeDependencyFixture(t, root, "catalogue.json", strings.Replace(data, change[0], change[1], 1))
		s := New(t.TempDir(), nil, nil, nil)
		if err := s.LoadSnapshot(root); err == nil || len(s.snapshot.byName) != 0 {
			t.Fatalf("accepted %v", change)
		}
	}
	root := snapshotFixture(t)
	s := New(t.TempDir(), nil, nil, nil)
	writeDependencyFixture(t, root, "packages/agent-reader/deployment/apm.lock.yaml", "different")
	if err := s.LoadSnapshot(root); err == nil {
		t.Fatal("accepted mismatched lock")
	}
}

func TestEditableProjectCapturesDeliveredSkill(t *testing.T) {
	s, agent := fixture(t)
	if err := s.LoadSnapshot(snapshotFixture(t)); err != nil {
		t.Fatal(err)
	}
	if err := s.SetAgentDependency(t.Context(), agent.ID, entities.AgentSkill, "skill-style", true, false); err != nil {
		t.Fatal(err)
	}
	dir, _, err := s.findMetadata(agent.ID)
	if err != nil {
		t.Fatal(err)
	}
	manifest := readDependencyFixture(t, dir, "apm.yml")
	if !strings.Contains(manifest, ".apm/resources/skill-style") || strings.Contains(manifest, s.snapshot.byName["skill-style"].dir) {
		t.Fatal(manifest)
	}
	path := filepath.Join(t.TempDir(), "skill")
	commit, err := s.captureLocalDependency(t.Context(), s.snapshot.byName["skill-style"].dir, path, "skill-style")
	if err != nil || commit != s.snapshot.Commit || readDependencyFixture(t, path, "SKILL.md") != "Style" {
		t.Fatal(err)
	}
}

func TestPrepareWorkspacePreservesUserFiles(t *testing.T) {
	dir := t.TempDir()
	if err := PrepareWorkspace(dir); err != nil {
		t.Fatal(err)
	}
	if data := readDependencyFixture(t, dir, ".gitignore"); data != "*\n" {
		t.Fatal(data)
	}
	writeDependencyFixture(t, dir, ".kiao-files", "custom")
	if err := PrepareWorkspace(dir); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(filepath.Join(dir, ".kiao-files")); err != nil || string(data) != "custom" {
		t.Fatal(err)
	}
}
