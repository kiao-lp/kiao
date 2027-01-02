package install

import (
	"errors"
	"kiao/worker/internal/toolbox/catalog"
	"kiao/worker/internal/toolbox/docker"
	toolfaults "kiao/worker/internal/toolbox/faults"
	"kiao/worker/internal/toolbox/inventory"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func writeRuntimeFixture(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o755); err != nil {
		t.Fatal(err)
	}
}

func TestDockerClientFromImageWithLegacyInstallation(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("Docker probe requires Linux")
	}
	svc := newTestService(t, nil, nil)
	imageRoot := t.TempDir()
	bin := filepath.Join(imageRoot, "bin", "docker")
	writeRuntimeFixture(t, bin, "#!/bin/sh\nexit 0\n")
	manifest := filepath.Join(imageRoot, "image-runtimes")
	writeRuntimeFixture(t, manifest, imageRoot+"\n")
	svc.imageRuntimes = readImageRuntimeInventory(manifest)
	t.Setenv("PATH", filepath.Dir(bin))
	t.Setenv("DOCKER_CONTEXT", "")
	t.Setenv("DOCKER_HOST", "unix://"+filepath.Join(imageRoot, "absent.sock"))
	if err := svc.ledger.Put(docker.ComponentID, inventory.Entry{Installed: true}); err != nil {
		t.Fatal(err)
	}

	row := rowByID(t, svc.State(t.Context()), docker.ComponentID)
	if row.DockerStatus != docker.DaemonUnavailable || row.State != StatePresent || row.CanInstall ||
		row.Runtime == nil || row.Runtime.Origin != RuntimeImage || row.Runtime.Path != bin {
		t.Fatalf("unexpected Docker row: %+v, runtime %+v", row, row.Runtime)
	}
	if _, err := svc.Uninstall([]string{docker.ComponentID}); !errors.Is(err, toolfaults.ErrNotInstalled) {
		t.Fatalf("uninstall of bundled client: %v", err)
	}
}

func TestGraphvizUsesTheImageRendererWithAnExistingToolbox(t *testing.T) {
	svc := newTestService(t, nil, nil)
	oldDot := filepath.Join(svc.cfg.BinDir(), "dot")
	imageRoot := t.TempDir()
	newDot := filepath.Join(imageRoot, "bin", "dot")
	writeRuntimeFixture(t, oldDot, "#!/bin/sh\necho 'dot - graphviz version 12.2.1'\n")
	writeRuntimeFixture(t, newDot, "#!/bin/sh\necho 'dot - graphviz version 16.1.2'\n")
	manifest := filepath.Join(imageRoot, "image-runtimes")
	writeRuntimeFixture(t, manifest, imageRoot+"\n")
	svc.imageRuntimes = readImageRuntimeInventory(manifest)
	t.Setenv("GRAPHVIZ_DOT", newDot)
	t.Setenv("PATH", svc.cfg.BinDir())

	row := rowByID(t, svc.State(t.Context()), "graphviz")
	if row.State != StatePresent || row.CanInstall || row.Version != "dot - graphviz version 16.1.2" ||
		row.Runtime == nil || row.Runtime.Origin != RuntimeImage || row.Runtime.Path != newDot {
		t.Fatalf("expected the renderer from the image, got %+v, runtime %+v", row, row.Runtime)
	}

	svc.cfg.RemotePlantUML = true
	row = rowByID(t, svc.State(t.Context()), "graphviz")
	if row.CanInstall || row.Version != "" || row.Runtime == nil || row.Runtime.Origin != RuntimeRenderer {
		t.Fatalf("expected an independently deployed renderer, got %+v, runtime %+v", row, row.Runtime)
	}
}

func TestRuntimeSourceFollowsTheActualAlpinePackageRevision(t *testing.T) {
	svc := newTestService(t, nil, nil)
	svc.cfg.Target = catalog.PlatformAlpine
	dir := t.TempDir()
	writeRuntimeFixture(t, filepath.Join(dir, "uv"), "#!/bin/sh\necho 'uv 0.13.10'\n")
	writeRuntimeFixture(t, filepath.Join(dir, "apk"), `#!/bin/sh
printf '%s is owned by %s\n' "$3" "$KIAO_TEST_APK_PACKAGE_ID"
`)
	manifest := filepath.Join(dir, "image-runtimes")
	writeRuntimeFixture(t, manifest, "uv-0.13.10-r0\n")
	svc.imageRuntimes = readImageRuntimeInventory(manifest)
	if err := os.MkdirAll(svc.cfg.Prefix, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir)
	for _, item := range []struct {
		packageID string
		origin    RuntimeOrigin
	}{
		{"uv-0.13.10-r0", RuntimeImage},
		{"uv-0.13.10-r1", RuntimeSystem},
	} {
		t.Setenv("KIAO_TEST_APK_PACKAGE_ID", item.packageID)
		row := rowByID(t, svc.State(t.Context()), "uv")
		if row.Runtime == nil || row.Runtime.Origin != item.origin || row.Runtime.Package != item.packageID {
			t.Errorf("runtime = %+v, want %s from %s", row.Runtime, item.packageID, item.origin)
		}
	}
}

func TestRefreshingManagedHarnessKeepsItsSwitch(t *testing.T) {
	svc := newTestService(t, nil, nil)
	old := inventory.Entry{Installed: true, Enabled: false, Version: "0.9.0"}
	if err := svc.ledger.Put("codex-cli", old); err != nil {
		t.Fatal(err)
	}
	if err := svc.record("codex-cli", inventory.Entry{Installed: true, Version: "0.9.1"}, &jobLog{}); err != nil {
		t.Fatal(err)
	}
	entry, _ := svc.ledger.Get("codex-cli")
	if entry.Enabled || entry.Version != "0.9.1" {
		t.Fatalf("expected an updated and still disabled harness, got %+v", entry)
	}
}
