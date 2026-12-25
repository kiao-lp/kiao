package filesystem

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"kiao/agentic-resource-manager/adapters/gitcli"
	"kiao/agentic-resource-manager/core/entities"
)

func TestPackageFileBrowserReadsOnlyVisibleEntries(t *testing.T) {
	s, agent := fixture(t)
	ctx, name := t.Context(), agent.Repository
	dir := filepath.Join(s.AgentRoot, name)
	const binary = "\x00\xff"
	writeDependencyFixture(t, dir, "docs/image.bin", binary)
	writeDependencyFixture(t, dir, "docs/dist/generated.txt", "built")
	if err := os.Mkdir(filepath.Join(dir, "docs", "empty"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(t.TempDir(), filepath.Join(dir, "docs", "linked")); err != nil {
		t.Fatal(err)
	}
	entries, err := s.ListFiles(ctx, name, "docs")
	if err != nil || len(entries) != 2 {
		t.Fatalf("visible entries: %+v, %v", entries, err)
	}
	empty, image := entries[0], entries[1]
	if empty.Path != "docs/empty" || !empty.IsDirectory || empty.ChildrenCount == nil || *empty.ChildrenCount != 0 ||
		image.Path != "docs/image.bin" || image.IsDirectory || image.Size != int64(len(binary)) {
		t.Fatalf("listing metadata: %+v", entries)
	}
	folder, err := s.FileInfo(ctx, name, "docs")
	if err != nil || folder == nil || folder.ChildrenCount == nil || *folder.ChildrenCount != 2 {
		t.Fatalf("folder metadata: %+v, %v", folder, err)
	}
	for _, hidden := range []string{"docs/linked", "docs/linked/inner", "docs/dist/generated.txt", "../other"} {
		if _, err := s.FileInfo(ctx, name, hidden); !errors.Is(err, entities.ErrInvalid) {
			t.Errorf("unexpected result for %s: %v", hidden, err)
		}
	}
	opened, err := s.OpenFile(ctx, name, image.Path)
	if err != nil {
		t.Fatal(err)
	}
	defer opened.Close()
	data, err := io.ReadAll(opened)
	if err != nil || string(data) != binary {
		t.Fatalf("raw image = %x, %v", data, err)
	}
}

func TestPackageSourcesCanBeCreatedMovedAndDeleted(t *testing.T) {
	ctx := t.Context()
	s := New(t.TempDir(), gitcli.Controller{}, nil, nil)
	name := "release-guidance"
	dir := filepath.Join(s.AgentRoot, name)
	if err := os.Mkdir(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if _, err := s.git(ctx, dir, "init", "-b", "main"); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, manifestFile), []byte("name: release-guidance\nversion: 1.0.0\n"), 0644); err != nil {
		t.Fatal(err)
	}
	path := ".apm/instructions/check.instructions.md"
	destination := ".apm/instructions/release.instructions.md"
	draft := entities.ResourceFile{Path: path, Content: "Review the release notes.\n"}.Versioned()
	if err := s.CreateResourceFile(ctx, name, draft); err != nil {
		t.Fatal(err)
	}
	if err := s.CreateResourceFile(ctx, name, draft); !errors.Is(err, entities.ErrConflict) {
		t.Fatalf("creation accepted an existing path: %v", err)
	}
	if err := s.MoveResourceFile(ctx, name, path, "../outside.md", draft.Revision); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("move accepted a path outside the package: %v", err)
	}
	if err := s.MoveResourceFile(ctx, name, path, destination, draft.Revision); err != nil {
		t.Fatal(err)
	}
	pkg, err := s.FindResource(ctx, name)
	if err != nil || pkg.Kind != "package" || !slices.Equal(pkg.InstructionFiles, []string{destination}) || slices.Contains(pkg.Files, path) {
		t.Fatalf("unexpected package after move: %+v %v", pkg, err)
	}
	catalogue, err := s.ListResources(ctx)
	if err != nil || len(catalogue) != 1 || catalogue[0].Name != name {
		t.Fatalf("unprefixed package missing from catalogue: %+v %v", catalogue, err)
	}
	moved, err := s.ReadResourceFile(ctx, name, destination)
	if err != nil || moved.Content != draft.Content || moved.Revision != draft.Revision {
		t.Fatalf("moved file: %+v %v", moved, err)
	}
	moved.Content += "Check for omissions.\n"
	if err := s.WriteResourceFile(ctx, name, *moved); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteResourceFile(ctx, name, destination, draft.Revision); !errors.Is(err, entities.ErrConflict) {
		t.Fatalf("deletion accepted a stale revision: %v", err)
	}
	if err := s.DeleteResourceFile(ctx, name, destination, moved.Versioned().Revision); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ReadResourceFile(ctx, name, destination); !errors.Is(err, entities.ErrNotFound) {
		t.Fatalf("deleted source still exists: %v", err)
	}
}

func TestPackageInstructionsExcludeDependencySourcesAndProjections(t *testing.T) {
	s, agent := fixture(t)
	dir := filepath.Join(s.AgentRoot, agent.Repository)
	writeDependencyFixture(t, dir, manifestFile, `name: agent-coder
dependencies:
  apm:
    - path: ./.apm/instructions/child
    - ./borrowed.instructions.md
`)
	want := []string{".apm/instructions/own.instructions.md", "docs/standalone.instructions.md", "instructions/legacy.instructions.md", "root.instructions.md"}
	for _, path := range append(slices.Clone(want),
		".apm/instructions/child/.apm/instructions/child.instructions.md",
		".apm/resources/captured/.apm/instructions/captured.instructions.md",
		".github/instructions/generated.instructions.md",
		"apm_modules/installed/.apm/instructions/installed.instructions.md",
		"borrowed.instructions.md") {
		writeDependencyFixture(t, dir, path, "Instruction body\n")
	}
	pkg, err := s.FindResource(t.Context(), agent.Repository)
	if err != nil || !slices.Equal(pkg.InstructionFiles, want) {
		t.Fatalf("package instructions = %+v, %v; want %v", pkg, err, want)
	}
}
