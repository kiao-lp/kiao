package search

import (
	"path/filepath"
	"testing"
)

func TestCreateIndexPDF(t *testing.T) {
	src := filepath.Join(t.TempDir(), "mixed-pages.pdf")
	mustWrite(t, src, mustRead(t, filepath.Join("testdata", "mixed-pages.pdf")))

	index, err := createIndex(src)
	if err != nil {
		t.Fatal(err)
	}
	if index != src+FormatMarkdown {
		t.Fatalf("index path = %q, want %q", index, src+FormatMarkdown)
	}
	// Page 1 splits a text operator across streams. Pages 2 and 3 are blank
	// and undecodable respectively. Page 4 keeps its original page number.
	const want = "## Page 1\n\nSplit across streams\n\n## Page 4\n\nStill indexed\n"
	if got := mustRead(t, index); got != want {
		t.Errorf("index = %q, want %q", got, want)
	}
}

func TestCreateIndexUnreadablePDF(t *testing.T) {
	src := filepath.Join(t.TempDir(), "unreadable.pdf")
	mustWrite(t, src, "not a PDF")
	if _, err := createIndex(src); err == nil {
		t.Fatal("expected an extraction error")
	}
	if index := ExistingIndexPath(src); index != "" {
		t.Errorf("unexpected index at %q", index)
	}
}
