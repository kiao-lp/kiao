package filesystem

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"kiao/agentic-resource-manager/adapters/gitcli"
	"kiao/agentic-resource-manager/core/entities"
)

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
	if err != nil || pkg.Kind != "package" || !slices.Contains(pkg.Files, destination) || slices.Contains(pkg.Files, path) {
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
