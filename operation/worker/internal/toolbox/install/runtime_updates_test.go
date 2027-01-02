//go:build linux

package install

import (
	"crypto/sha256"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"

	"kiao/worker/internal/core/equipment"
	"kiao/worker/internal/toolbox/catalog"
	toolconfig "kiao/worker/internal/toolbox/config"
	"kiao/worker/internal/toolbox/inventory"
	"kiao/worker/internal/toolbox/jdk"
)

func updateJob(t *testing.T, s *Service, id string) *ToolboxJobDto {
	t.Helper()
	job, err := s.Update(id)
	if err != nil {
		t.Fatal(err)
	}
	if job.Op != "update" || job.IDs[len(job.IDs)-1] != id {
		t.Fatalf("unexpected job: %+v", job)
	}
	return waitForHarnessJob(t, s, job.ID)
}

func pythonIndex(t *testing.T, libc string) string {
	t.Helper()
	arch := map[string]string{"amd64": "x86_64", "arm64": "aarch64"}[runtime.GOARCH]
	if arch == "" {
		t.Skip("requires an x86_64 or aarch64 build")
	}
	return strings.NewReplacer("ARCH", arch, "LIBC", libc).Replace(`{
		"cpython-3.12.9-linux-ARCH-LIBC":{},
		"cpython-3.12.10-linux-ARCH-LIBC":{},
		"cpython-3.12.11rc1-linux-ARCH-LIBC":{},
		"cpython-3.12.13+freethreaded-linux-ARCH-LIBC":{},
		"cpython-3.12.15-linux-ARCH-other":{},
		"cpython-3.12.16-linux-mips-LIBC":{},
		"pypy-3.12.17-linux-ARCH-LIBC":{},
		"cpython-3.14.12-linux-ARCH-LIBC":{},
		"cpython-3.15.1-linux-ARCH-LIBC":{}
	}`)
}

func TestReleaseChecksFollowInstalledBranches(t *testing.T) {
	s := newTestService(t, nil, nil)
	s.cfg.Target = catalog.PlatformDebian
	host := t.TempDir()
	t.Setenv("PATH", host)
	t.Setenv("UV_PYTHON_DOWNLOADS_JSON_URL", "")
	writeVersionFixture(t, filepath.Join(host, "node"), "v24.9.1")
	writeVersionFixture(t, filepath.Join(host, "npm"), "11.0.0")
	writeVersionFixture(t, filepath.Join(host, "vibe-acp"), "vibe-acp 3.2.9")
	s.cfg.BundledPath = t.TempDir()
	writePiFixture(t, s.cfg.BundledPath, equipment.PiVersion, piWSVersion, piMinimatchVersion)
	writePython(t, filepath.Join(host, "python3.12"), "3.12.9")
	writePython(t, filepath.Join(host, "python3.14"), "3.14.12")
	writeTestJDK(t, s.cfg.JavaDir("21"), "21.0.9+10-LTS")
	writeTestJDK(t, s.cfg.JavaDir("25"), "25.0.5+8")
	for _, id := range []string{"jdk", "jdk-25"} {
		if err := s.ledger.Put(id, inventory.Entry{Installed: true, Version: "stale"}); err != nil {
			t.Fatal(err)
		}
	}
	python := pythonIndex(t, "gnu")
	var pythonRequests atomic.Int32
	s.releaseClient.Transport = harnessReleaseFixture(func(r *http.Request) (int, string, string) {
		switch r.URL.String() {
		case nodeDistIndex:
			return 200, `[{"version":"v26.1.0","lts":"New"},{"version":"v24.10.1-rc.1","lts":false},{"version":"v24.10.0","lts":"Old"},{"version":"v24.9.9","lts":"Old"}]`, ""
		case vibeRegistry:
			return 200, `{"releases":{"4.0.0":[{}],"3.2.10":[{"yanked":false}],"3.3.0":[{"yanked":true}],"3.2.11rc1":[{}]}}`, ""
		case piRegistry:
			return 200, `{"versions":{"2.0.0":{},"1.8.0":{},"1.11.0-beta.1":{},"1.10.0":{"dist":{"integrity":"sha512-fixture"}},"1.11.1":{"deprecated":"withdrawn"}}}`, ""
		case pythonDownloads:
			pythonRequests.Add(1)
			return 200, python, ""
		}
		release := "21.0.10+1"
		if strings.Contains(r.URL.Path, "/25/") {
			release = "25.0.5.1+2"
		}
		if r.URL.Host == "api.adoptium.net" {
			return 200, temurinFixture(release, "archive"), ""
		}
		return 404, "", ""
	})
	updates := s.CheckUpdates(t.Context())
	for id, version := range map[string]string{"jdk": "21.0.10+1", "jdk-25": "25.0.5.1+2", "node": "24.10.0", "vibe-cli": "3.2.10", "pi-cli": "1.10.0", "python": "3.12.10"} {
		if updates[id] != (ToolboxUpdateDto{Version: version}) {
			t.Errorf("%s: %+v, want %s", id, updates[id], version)
		}
	}
	if pythonRequests.Load() != 1 {
		t.Errorf("requested the same Python index %d times", pythonRequests.Load())
	}
	if len(updates) != 6 {
		t.Errorf("unexpected releases %+v", updates)
	}
	for _, id := range []string{"fetch", "uv", "ffmpeg", "graphviz", "docker-engine", "not-in-catalogue"} {
		if _, err := s.Update(id); err == nil {
			t.Errorf("update accepted for %s", id)
		}
	}
	s.cfg.Prefix = ""
	if len(s.CheckUpdates(t.Context())) != 0 {
		t.Fatal("read-only toolbox offered updates")
	}
	if _, err := s.Update("node"); err == nil {
		t.Fatal("read-only toolbox accepted update")
	}
}

func temurinFixture(version, archive string) string {
	return fmt.Sprintf(`[{"release_name":"jdk-%s","binary":{"package":{"link":"https://example.com/jdk.tgz","checksum":"%x"}}}]`, version, sha256.Sum256([]byte(archive)))
}

func runtimeArchive(t *testing.T, root string) string {
	t.Helper()
	data, err := exec.Command("tar", "-czf", "-", "-C", root, "runtime").Output()
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func TestUpdateDownloadsTheSelectedNodeAndJDK(t *testing.T) {
	s := newTestService(t, nil, nil)
	s.cfg.Target = catalog.PlatformDebian
	host := t.TempDir()
	writeVersionFixture(t, filepath.Join(host, "node"), "v24.9.1")
	writeVersionFixture(t, filepath.Join(host, "npm"), "11.0.0")
	t.Setenv("PATH", host+":"+os.Getenv("PATH"))
	t.Setenv("JAVA_HOME", host)
	writeTestJDK(t, host, "25.0.5+8")
	root := t.TempDir()
	writeTestJDK(t, filepath.Join(root, "runtime"), "25.0.5.1+2-LTS")
	jdkArchive := runtimeArchive(t, root)
	root = t.TempDir()
	writeRuntimeFixture(t, filepath.Join(root, "runtime/bin/node"), "#!/bin/sh\necho v24.10.1\n")
	writeRuntimeFixture(t, filepath.Join(root, "runtime/bin/npm"), "#!/bin/sh\necho 11.0.0\n")
	nodeArchive := runtimeArchive(t, root)
	arch, ok := toolconfig.HostArch()
	if !ok {
		t.Skip("unsupported archive architecture")
	}
	name := "node-v24.10.1-linux-" + arch + ".tar.gz"
	s.releaseClient.Transport = harnessReleaseFixture(func(r *http.Request) (int, string, string) {
		switch r.URL.Path {
		case "/dist/index.json":
			return 200, `[{"version":"v26.0.0","lts":"New"},{"version":"v24.10.1","lts":"Old"}]`, ""
		case "/dist/v24.10.1/SHASUMS256.txt":
			return 200, fmt.Sprintf("%x  %s", sha256.Sum256([]byte(nodeArchive)), name), ""
		case "/dist/v24.10.1/" + name:
			return 200, nodeArchive, ""
		case "/v3/assets/latest/25/hotspot":
			return 200, temurinFixture("25.0.5.1+2", jdkArchive), ""
		case "/jdk.tgz":
			return 200, jdkArchive, ""
		}
		return 404, "", ""
	})
	for id, version := range map[string]string{"node": "v24.10.1", "jdk-25": "25.0.5.1+2-LTS"} {
		if job := updateJob(t, s, id); job.State != JobDone {
			t.Fatalf("%+v", job)
		}
		row := s.rowFor(t.Context(), s.catalog.ByID[id], s.cfg.Platform(), nil)
		if row.State != StateInstalled || !row.ChecksUpdates || row.Version != version {
			t.Fatalf("%+v", row)
		}
		if job := updateJob(t, s, id); job.State != JobDone || !strings.Contains(job.Log, "up to date") {
			t.Fatalf("%+v", job)
		}
	}
	if got := harnessVersion(t.Context(), filepath.Join(host, "node")); got != "v24.9.1" {
		t.Errorf("host node replaced by %s", got)
	}
}

func TestUpdateUsesExactUVVersionsAndPreservesDisabledVibe(t *testing.T) {
	s := newTestService(t, nil, nil)
	host := t.TempDir()
	t.Setenv("PATH", s.cfg.BinDir()+":"+host)
	t.Setenv("UV_PYTHON_DOWNLOADS_JSON_URL", "")
	writePython(t, filepath.Join(host, "python3.12"), "3.12.9")
	writeVersionFixture(t, filepath.Join(host, "vibe-acp"), "vibe-acp 3.2.3")
	if err := s.SetRegistered([]string{"vibe-cli"}, false); err != nil {
		t.Fatal(err)
	}
	writeRuntimeFixture(t, filepath.Join(host, "uv"), `#!/bin/sh
case "$*" in
 "python install --python-downloads-json-url `+pythonDownloads+` --default 3.12.10")
   printf '#!/bin/sh\necho Python 3.12.10\n' > "$UV_PYTHON_BIN_DIR/python3.12"
   /bin/chmod +x "$UV_PYTHON_BIN_DIR/python3.12" ;;
 "tool install --upgrade --python 3.12 mistral-vibe==3.3.0")
   printf '#!/bin/sh\necho vibe-acp 3.3.0\n' > "$UV_TOOL_BIN_DIR/vibe-acp"
   /bin/chmod +x "$UV_TOOL_BIN_DIR/vibe-acp"
   echo "Installed 2 executables: vibe, vibe-acp" ;;
 "tool list") echo "mistral-vibe v3.3.0" ;;
 *) echo "unexpected uv arguments $*" >&2; exit 1 ;;
esac
`)
	s.cfg.Target = catalog.PlatformDebian
	python := pythonIndex(t, "gnu")
	s.releaseClient.Transport = harnessReleaseFixture(func(r *http.Request) (int, string, string) {
		switch r.URL.String() {
		case vibeRegistry:
			return 200, `{"releases":{"3.3.0":[{}]}}`, ""
		case pythonDownloads:
			return 200, python, ""
		}
		return 404, "", ""
	})
	for id, version := range map[string]string{"vibe-cli": "3.3.0", "python": "3.12.10"} {
		job := updateJob(t, s, id)
		if job.State != JobDone {
			t.Fatal(job)
		}
		entry, _ := s.ledger.Get(id)
		if !entry.Installed || entry.Enabled || entry.Version != version || filepath.Dir(entry.Command) != s.cfg.BinDir() {
			t.Fatal(entry)
		}
	}
	if got := harnessVersion(t.Context(), filepath.Join(host, "python3.12")); got != "Python 3.12.9" {
		t.Fatalf("host interpreter changed: %s", got)
	}
}

func TestUpdateSkipsUnownedTargetsAndPinnedRecipes(t *testing.T) {
	s := newTestService(t, nil, nil)
	writePython(t, filepath.Join(s.cfg.BinDir(), "python3.12"), "3.12.8")
	writeTestJDK(t, s.cfg.JavaDir("21"), "21.0.7+3")
	for _, id := range []string{"python", "jdk"} {
		comp := s.catalog.ByID[id]
		if s.rowFor(t.Context(), comp, s.cfg.Platform(), nil).ChecksUpdates {
			t.Errorf("offered to overwrite %s", id)
		}
		if _, err := s.Update(id); err == nil {
			t.Errorf("accepted overwrite of %s", id)
		}
	}
	for _, id := range []string{"claude-cli", "codex-cli", "node", "vibe-cli", "pi-cli", "python"} {
		comp := s.catalog.ByID[id]
		r := comp.Recipes[catalog.PlatformGeneric]
		r.MinorUpdates = false
		r.Version = "1.7.0"
		comp.Recipes = map[string]catalog.Recipe{catalog.PlatformGeneric: r}
		if _, ok := s.updateRecipe(comp, catalog.PlatformGeneric); ok {
			t.Errorf("ignored pin on %s", id)
		}
	}
}

func TestAlpineAndMirroredPythonReleaseFormats(t *testing.T) {
	s := newTestService(t, nil, nil)
	s.cfg.Target = catalog.PlatformAlpine
	dir := t.TempDir()
	t.Setenv("PATH", dir)
	writeRuntimeFixture(t, filepath.Join(dir, "apk"), `#!/bin/sh
case "$*" in
  "list --available --no-cache openjdk21-jdk") echo 'openjdk21-jdk-21.0.13.1_p12-r1 x86_64 {openjdk21}' ;;
  "list --available --no-cache nodejs") echo 'nodejs-24.10.0-r0 x86_64 {nodejs}' ;;
  *) exit 1 ;;
esac
`)
	mirror := filepath.Join(dir, "download.json")
	if err := os.WriteFile(mirror, []byte(pythonIndex(t, "musl")), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("UV_PYTHON_DOWNLOADS_JSON_URL", "file://"+mirror)
	in := newInstaller(s.cfg, &jobLog{})
	for _, tc := range []struct{ id, installed, expected string }{
		{"node", "v24.9.0", "24.10.0"}, {"node", "v22.9.0", ""},
		{"jdk", "21.0.13.1+9-LTS", "21.0.13.1+12"}, {"jdk", "21.0.13.1+12-LTS", ""},
		{"python-3.14", "3.14.10", "3.14.12"},
	} {
		r, _ := s.catalog.ByID[tc.id].RecipeFor(s.cfg.Platform())
		got, err := in.newerRelease(t.Context(), r, tc.installed)
		if err != nil || got.version != tc.expected {
			t.Errorf("%+v: %+v, %v", tc, got, err)
		}
	}
}

func TestUpdatePiValidatesBeforePublishingAndKeepsSelectedInstallations(t *testing.T) {
	s := newTestService(t, nil, nil)
	const id, version = "pi-cli", "1.10.0"
	previous := writePiFixture(t, s.cfg.Prefix, equipment.PiVersion, piWSVersion, piMinimatchVersion)
	if err := s.ledger.Put(id, inventory.Entry{Installed: true, Version: equipment.PiVersion, Command: previous}); err != nil {
		t.Fatal(err)
	}
	fixture := writePiFixture(t, t.TempDir(), version, piWSVersion, piMinimatchVersion)
	t.Setenv("KIAO_TEST_PI_TREE", filepath.Dir(filepath.Dir(fixture)))
	host := t.TempDir()
	t.Setenv("PATH", host+":"+os.Getenv("PATH"))
	s.releaseClient.Transport = harnessReleaseFixture(func(r *http.Request) (int, string, string) {
		if r.URL.String() == piRegistry {
			return 200, `{"versions":{"1.10.0":{"dist":{"integrity":"sha512-fixture"}}}}`, ""
		}
		return 404, "", ""
	})
	writeRuntimeFixture(t, filepath.Join(host, "npm"), `#!/bin/sh
case " $* " in *" --ignore-scripts "*) ;; *) exit 1 ;; esac
case "$1" in
  install)
    grep -q '"@earendil-works/pi-coding-agent":"1.10.0"' package.json || exit 1
    echo '{"packages":{"node_modules/@earendil-works/pi-coding-agent":{"version":"1.10.0","integrity":"'"$KIAO_TEST_DIGEST"'"}}}' > package-lock.json ;;
  ci) cp -R "$KIAO_TEST_PI_TREE/node_modules" . ;;
  *) exit 1 ;;
esac
`)
	const node = `#!/bin/sh
case "$1" in
  --version) echo v24.1.0 ;;
  --eval) exit 0 ;;
  --require)
    case "$4" in
      --version) echo 1.10.0 ;;
      --mode)
        read -r request
        [ "$request" = '{"type":"get_state","id":"check"}' ] || exit 1
        echo '{"id":"check","type":"response","command":"get_state","success":true}' ;;
      *) exit 1 ;;
    esac ;;
  *) exit 1 ;;
esac
`
	next := filepath.Join(s.cfg.Prefix, "pi", version)
	writeRuntimeFixture(t, filepath.Join(host, "node"), strings.Replace(node, "true", "false", 1))
	for _, tc := range []struct{ digest, reason string }{{"sha512-wrong", "digest"}, {"sha512-fixture", "RPC"}} {
		t.Setenv("KIAO_TEST_DIGEST", tc.digest)
		if job := updateJob(t, s, id); job.State != JobFailed || !strings.Contains(job.Error, tc.reason) {
			t.Fatalf("expected refusal on %s, got %+v", tc.reason, job)
		}
		if _, err := os.Stat(next); !os.IsNotExist(err) {
			t.Fatal("failed update published a runtime")
		}
		if got := s.HarnessInstallations(); len(got) != 1 || got[0].Path != previous {
			t.Fatalf("failed update affected the old Pi: %+v", got)
		}
	}
	writeRuntimeFixture(t, filepath.Join(host, "node"), node)
	if job := updateJob(t, s, id); job.State != JobDone {
		t.Fatalf("%+v", job)
	}
	updated := filepath.Join(next, "bin", "pi")
	checkBoth := func() {
		t.Helper()
		got := s.HarnessInstallations()
		if len(got) != 2 || got[0].ID != "pi-"+version || got[0].Path != updated || got[1].Path != previous {
			t.Fatalf("expected both versions after update: %+v", got)
		}
		if entry, _ := s.ledger.Get(id); entry.Enabled || entry.Version != version {
			t.Fatalf("disabled Pi changed after update: %+v", entry)
		}
	}
	checkBoth()
	if err := os.Remove(updated); err != nil {
		t.Fatal(err)
	}
	repair, err := s.Install([]string{id})
	if err != nil {
		t.Fatal(err)
	}
	if job := waitForHarnessJob(t, s, repair.ID); job.State != JobDone {
		t.Fatalf("repair failed: %+v", job)
	}
	checkBoth()
	s.OnHarnessInstallationRemoval(func(id string) []string {
		if id != "pi-"+version {
			t.Fatalf("checked wrong installation %s", id)
		}
		return []string{"work"}
	})
	if _, err := s.Uninstall([]string{id}); err == nil || !strings.Contains(err.Error(), "work") {
		t.Fatalf("removing Pi used by a profile: %v", err)
	}
	s.OnHarnessInstallationRemoval(nil)
	remove, err := s.Uninstall([]string{id})
	if err != nil {
		t.Fatal(err)
	}
	if job := waitForHarnessJob(t, s, remove.ID); job.State != JobDone {
		t.Fatalf("removal failed: %+v", job)
	}
	if entry, _ := s.ledger.Get(id); entry.Enabled || entry.Command != previous || entry.Version != equipment.PiVersion {
		t.Fatalf("did not restore previous Pi: %+v", entry)
	}
}

func TestAlpineUpgradeVerifiesTheNamedPackages(t *testing.T) {
	s := newTestService(t, nil, nil)
	s.cfg.Target = catalog.PlatformAlpine
	if err := s.cfg.EnsureLayout(); err != nil {
		t.Fatal(err)
	}
	host := t.TempDir()
	t.Setenv("PATH", host)
	t.Setenv("JAVA_HOME", host)
	writeRuntimeFixture(t, filepath.Join(host, "apk"), `#!/bin/sh
case "$*" in
  "upgrade --no-cache nodejs npm"|"upgrade --no-cache openjdk21-jdk") exit 0 ;;
  *) exit 1 ;;
esac
`)
	writeVersionFixture(t, filepath.Join(host, "node"), "v24.10.0")
	writeVersionFixture(t, filepath.Join(host, "npm"), "11.0.0")
	writeTestJDK(t, host, "21.0.13.1+2-alpine-r0")
	in := newInstaller(s.cfg, &jobLog{})
	for _, tc := range []struct{ id, target, installed string }{
		{"node", "24.10.0", "v24.10.0"},
		{"jdk", "21.0.13.1+2", "21.0.13.1+2-alpine-r0"},
	} {
		comp := s.catalog.ByID[tc.id]
		recipe, _ := comp.RecipeFor(s.cfg.Platform())
		if recipe.IsJDK() && jdk.Version(jdk.Home(s.cfg, recipe), recipe.Version) != "" {
			// A real system JDK takes precedence over the test's JAVA_HOME.
			continue
		}
		got, err := in.installUpdate(comp, recipe, release{version: tc.target})
		if err != nil || got.Version != tc.installed {
			t.Errorf("%s upgrade = %+v, %v", tc.id, got, err)
		}
		if _, err := in.installUpdate(comp, recipe, release{version: tc.target + "9"}); err == nil {
			t.Errorf("accepted the wrong %s version", tc.id)
		}
	}
}

func TestUnusableReleaseMetadataDoesNotStartAnInstallation(t *testing.T) {
	s := newTestService(t, nil, nil)
	s.cfg.Target = catalog.PlatformDebian
	t.Setenv("UV_PYTHON_DOWNLOADS_JSON_URL", "")
	in := newInstaller(s.cfg, &jobLog{})
	in.client.Transport = harnessReleaseFixture(func(r *http.Request) (int, string, string) {
		switch r.URL.String() {
		case piRegistry:
			return 200, `{"versions":{"1.10.0":{"dist":{}}}}`, ""
		case vibeRegistry:
			return 503, "", ""
		case nodeDistIndex:
			return 200, `[{"version":"v26.1.0","lts":"New"}]`, ""
		case pythonDownloads:
			return 200, `{"cpython-3.14.12-linux-x86_64-gnu":{}}`, ""
		}
		return 200, `[{"release_name":"jdk-21.0.15+4","binary":{"package":{"link":"https://example.com/jdk.tgz"}}}]`, ""
	})
	for _, tc := range []struct{ id, installed string }{
		{"pi-cli", "1.7.0"}, {"vibe-cli", "3.2.3"}, {"node", "v24.10.0"},
		{"node", "unknown"}, {"python", "3.12.9"}, {"jdk", "21.0.13+2"}, {"jdk", "21-ea"},
	} {
		recipe, _ := s.catalog.ByID[tc.id].RecipeFor(s.cfg.Platform())
		if next, err := in.newerRelease(t.Context(), recipe, tc.installed); err == nil || next.version != "" {
			t.Errorf("%s (%s) selected %+v, err=%v", tc.id, tc.installed, next, err)
		}
	}
}
