package install

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	toolcatalog "kiao/worker/internal/toolbox/catalog"
	"kiao/worker/internal/toolbox/inventory"
)

func writePython(t *testing.T, path, version string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("#!/bin/sh\necho 'Python "+version+"'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
}

func TestPythonInventoryUsesTheInterpreterAndItsOwner(t *testing.T) {
	s := newTestService(t, nil, nil)
	s.cfg.Target = toolcatalog.PlatformAlpine
	host := t.TempDir()
	t.Setenv("PATH", host)
	writePython(t, filepath.Join(host, "python3"), "3.14.10")
	writePython(t, filepath.Join(host, "python3.12"), "3.14.10") // misnamed system link

	// An old Alpine ledger recorded whichever interpreter apk called python3.
	if err := s.ledger.Put("python", inventory.Entry{Installed: true, Version: "Python 3.14.10"}); err != nil {
		t.Fatal(err)
	}
	s, err := Start(s.cfg, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	row := func(id string) ToolboxComponentDto {
		return s.rowFor(t.Context(), s.catalog.ByID[id], s.cfg.Platform(), nil)
	}
	if r := row("python"); r.State != StateAvailable || r.Version != "" {
		t.Fatal(r)
	}
	if r := row("python-3.14"); r.State != StatePresent || r.Version != "3.14.10" || !r.CanInstall {
		t.Fatal(r)
	}
	if _, err := s.Uninstall([]string{"python"}); err == nil {
		t.Fatal("the old apk record authorized removal of a uv installation")
	}
	if bin, ok := s.RuntimeBinary("python-3.14"); !ok || bin != filepath.Join(host, "python3") {
		t.Fatalf("resolved system Python as %q", bin)
	}

	// A native ledger stored the series alone. A missing managed interpreter
	// still needs repair when another installation of its series is on PATH.
	s.cfg.Target = toolcatalog.PlatformGeneric
	writePython(t, filepath.Join(host, "python3.12"), "3.12.15")
	if err := s.ledger.Put("python", inventory.Entry{Installed: true, Version: "3.12"}); err != nil {
		t.Fatal(err)
	}
	if r := row("python"); r.State != StateMissing || r.Version != "" || !r.CanInstall {
		t.Fatal(r)
	}
	if _, found := s.RuntimeBinary("python"); found || s.isPresent(s.catalog.ByID["python"], s.cfg.Platform()) {
		t.Fatal("the host satisfied a missing managed Python")
	}
	bin := filepath.Join(s.cfg.BinDir(), "python3.12")
	writePython(t, bin, "3.12.16")
	if r := row("python"); r.State != StateInstalled || r.Version != "3.12.16" || !r.CanInstall || r.Reason != bin {
		t.Fatal(r)
	}
}

func TestPythonInstallUpgradesOnlyTheRequestedBranch(t *testing.T) {
	s := newTestService(t, nil, nil)
	if err := s.cfg.EnsureLayout(); err != nil {
		t.Fatal(err)
	}
	// A successful uv exit still requires a matching, executable interpreter.
	if err := os.WriteFile(filepath.Join(s.cfg.BinDir(), "uv"), []byte("#!/bin/sh\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("UV_PYTHON_DOWNLOADS_JSON_URL", "file:///fixture")
	for _, tc := range []struct{ id, platform, args, version string }{
		{"python", toolcatalog.PlatformDebian, "--upgrade --default 3.12", "3.12.16"},
		{"python", toolcatalog.PlatformAlpine, "--upgrade 3.12", "3.12.16"},
		{"python-3.14", toolcatalog.PlatformDebian, "--upgrade 3.14", "3.14.10"},
		{"python-3.14", toolcatalog.PlatformAlpine, "--upgrade 3.14", "3.14.10"},
	} {
		log := &jobLog{}
		in := newInstaller(s.cfg, log)
		recipe, _ := s.catalog.ByID[tc.id].RecipeFor(tc.platform)
		writePython(t, filepath.Join(s.cfg.BinDir(), recipe.Bin), tc.version)
		actual, err := in.installUVPython(recipe)
		if err != nil || actual != tc.version || !strings.Contains(log.String(), "python install "+tc.args+"\n") {
			t.Fatalf("%s/%s returned %q, %v; log %s", tc.platform, tc.id, actual, err, log.String())
		}
	}
	recipe, _ := s.catalog.ByID["python-3.14"].RecipeFor(toolcatalog.PlatformAlpine)
	writePython(t, filepath.Join(s.cfg.BinDir(), recipe.Bin), "3.12.16")
	if _, err := newInstaller(s.cfg, &jobLog{}).installUVPython(recipe); err == nil {
		t.Fatal("installation accepted the wrong interpreter")
	}
}

func TestPythonRemovalPreservesOlderUVToolEnvironments(t *testing.T) {
	s := newTestService(t, nil, nil)
	env := s.cfg.InstallEnv()
	old := filepath.Join(env["UV_PYTHON_INSTALL_DIR"], "cpython-3.12.15", "bin", "python")
	writePython(t, old, "3.12.15")
	venv := filepath.Join(env["UV_TOOL_DIR"], "mcp-server-fetch", "bin")
	if err := os.MkdirAll(venv, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(old, filepath.Join(venv, "python")); err != nil {
		t.Fatal(err)
	}
	recipe, _ := s.catalog.ByID["python"].RecipeFor(toolcatalog.PlatformGeneric)
	if err := newInstaller(s.cfg, &jobLog{}).uninstallUVPython(recipe); err == nil || !strings.Contains(err.Error(), "mcp-server-fetch uses") {
		t.Fatalf("removal of a Python still in use by a server: %v", err)
	}
}
