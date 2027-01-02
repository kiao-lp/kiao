package config

import (
	"os"
	"path/filepath"
	"testing"

	coreconfig "kiao/worker/internal/core/config"
)

func TestResolveFolderWithRelativeDCMSRoot(t *testing.T) {
	base := t.TempDir()
	t.Chdir(base)
	if err := os.MkdirAll(filepath.Join("store", "docs"), 0o755); err != nil {
		t.Fatal(err)
	}
	cfg := &Config{Config: &coreconfig.Config{
		DCMSRoot: "store", StatePath: coreconfig.DefaultStatePath("store"),
	}}

	resolved, err := cfg.ResolveFolder("/docs")
	if err != nil {
		t.Fatal(err)
	}
	wantDirectory, err := filepath.EvalSymlinks(filepath.Join(base, "store", "docs"))
	if err != nil {
		t.Fatal(err)
	}
	if resolved.StorePath != "docs" || resolved.AbsolutePath != wantDirectory {
		t.Errorf("resolved folder = %+v, want store path %q and absolute path %q", resolved, "docs", wantDirectory)
	}
}
