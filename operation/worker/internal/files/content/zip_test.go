package content

import (
	"archive/zip"
	"errors"
	"io"
	"kiao/worker/internal/core/filesystem"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
)

func TestCreateZipPreservesSiblingsAndExcludesPrivateDirectories(t *testing.T) {
	root := t.TempDir()
	svc := NewFileService(&filesystem.Storage{Root: root, StateDir: "docs/course/.state"}, nil)
	mustWrite(t, filepath.Join(root, "docs/course/.state/transcript"), "private")
	mustWrite(t, filepath.Join(root, "docs/course/.git/config"), "git")
	mustWrite(t, filepath.Join(root, "docs/course/lesson.txt"), "hello")
	mustMkdir(t, root, "docs/course/empty")
	mustWrite(t, filepath.Join(root, "docs/course.zip"), "original")
	mustMkdir(t, root, "docs/course (copy).zip")

	result, err := svc.CreateZip("/docs/course/")
	if err != nil {
		t.Fatal(err)
	}
	if result.Path != "docs/course (copy 2).zip" {
		t.Fatalf("created %q", result.Path)
	}
	if got := mustRead(t, filepath.Join(root, "docs/course.zip")); got != "original" {
		t.Errorf("previous archive changed to %q", got)
	}
	archive, err := zip.OpenReader(filepath.Join(root, result.Path))
	if err != nil {
		t.Fatal(err)
	}
	defer archive.Close()
	var names []string
	for _, f := range archive.File {
		names = append(names, f.Name)
	}
	if want := []string{"course/", "course/empty/", "course/lesson.txt"}; !reflect.DeepEqual(names, want) {
		t.Errorf("archive has %v, want %v", names, want)
	}
	if _, err := svc.CreateZip("docs/course/.state"); !errors.Is(err, filesystem.ErrStatePath) {
		t.Errorf("archiving state returned %v", err)
	}
}

func TestCreateZipConcurrentRequestsKeepDistinctArchives(t *testing.T) {
	root := t.TempDir()
	svc := newTestService(root)
	mustMkdir(t, root, "notes")
	var group sync.WaitGroup
	paths := make([]string, 4)
	for i := range paths {
		group.Go(func() {
			result, err := svc.CreateZip("notes")
			if err != nil {
				t.Error(err)
			}
			paths[i] = result.Path
		})
	}
	group.Wait()
	seen := make(map[string]bool)
	for _, path := range paths {
		if path == "" || seen[path] {
			t.Fatalf("expected distinct archive names, got %q", paths)
		}
		seen[path] = true
	}
}

func TestCreateZipDiscardsTemporaryFileIfDestinationIsProtected(t *testing.T) {
	root := t.TempDir()
	svc := NewFileService(&filesystem.Storage{Root: root, StateDir: "notes.zip"}, nil)
	mustMkdir(t, root, "notes")
	if _, err := svc.CreateZip("notes"); !errors.Is(err, filesystem.ErrStatePath) {
		t.Fatalf("expected a protected destination, got %v", err)
	}
	if entries, err := os.ReadDir(root); err != nil || len(entries) != 1 || entries[0].Name() != "notes" {
		t.Fatalf("unexpected files after failure: %v, %v", entries, err)
	}
}

type fullDisk struct{}

func (fullDisk) Write([]byte) (int, error) { return 0, io.ErrShortWrite }

func TestZipFolderReportsFailureOnFinalFlush(t *testing.T) {
	root := t.TempDir()
	mustMkdir(t, root, "empty")
	if err := newTestService(root).ZipFolder("empty", fullDisk{}); !errors.Is(err, io.ErrShortWrite) {
		t.Fatalf("expected a write error, got %v", err)
	}
}
