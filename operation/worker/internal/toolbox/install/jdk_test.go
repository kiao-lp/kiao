//go:build linux

package install

import (
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	toolcatalog "kiao/worker/internal/toolbox/catalog"
	"kiao/worker/internal/toolbox/inventory"
	"kiao/worker/internal/toolbox/jdk"
)

func writeTestJDK(t *testing.T, home, version string) {
	t.Helper()
	bin := filepath.Join(home, "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"java", "javac"} {
		banner := name + " " + version
		if err := os.WriteFile(filepath.Join(bin, name), []byte("#!/bin/sh\necho '"+banner+"'\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(home, "release"), []byte("JAVA_RUNTIME_VERSION=\""+version+"\"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestJDKInventoryUsesTheMatchingHomeAndLedger(t *testing.T) {
	s := newTestService(t, nil, nil)
	host := t.TempDir()
	writeTestJDK(t, host, "25.0.5.1+2")
	t.Setenv("JAVA_HOME", host)
	t.Setenv("PATH", filepath.Join(host, "bin"))
	writeTestJDK(t, filepath.Join(s.cfg.Prefix, "java"), "21.0.13+9")
	if err := s.ledger.Put("jdk", inventory.Entry{Installed: true, Version: "openjdk 21.0.13"}); err != nil {
		t.Fatal(err)
	}
	row := func(id string) ToolboxComponentDto {
		t.Helper()
		comp, _ := s.catalog.Get(id)
		return s.rowFor(t.Context(), comp, toolcatalog.PlatformGeneric, nil)
	}
	if r := row("jdk"); r.State != StateInstalled || r.Version != "21.0.13+9" || !r.CanInstall {
		t.Fatal(r)
	}
	if r := row("jdk-25"); r.State != StatePresent || r.Version != "25.0.5.1+2" || !strings.Contains(r.Reason, host) || !r.CanInstall {
		t.Fatal(r)
	}
	if java, ok := s.RuntimeBinary("jdk-25"); !ok || java != filepath.Join(host, "bin", "java") {
		t.Fatalf("Java 25 resolved to %q", java)
	}
	if _, err := s.Uninstall([]string{"jdk-25"}); err == nil {
		t.Fatal("uninstall accepted a host JDK")
	}

	// A lost compiler needs repair even when the host has the requested JDK.
	if err := os.Remove(filepath.Join(s.cfg.JavaDir("21"), "bin", "javac")); err != nil {
		t.Fatal(err)
	}
	writeTestJDK(t, host, "21.0.13.1+2")
	if r := row("jdk"); r.State != StateMissing || !r.CanInstall || r.Version != "" {
		t.Fatal(r)
	}
	if s.isPresent(s.catalog.ByID["jdk"], toolcatalog.PlatformGeneric) {
		t.Fatal("a missing managed compiler satisfied a JDK dependency")
	}
}

func TestJDKRejectsDifferentRuntimeAndCompilerMajors(t *testing.T) {
	home, compiler := t.TempDir(), t.TempDir()
	writeTestJDK(t, home, "21.0.13.1+2")
	writeTestJDK(t, compiler, "25.0.5.1+2")
	javac := filepath.Join(home, "bin", "javac")
	if err := os.Remove(javac); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(compiler, "bin", "javac"), javac); err != nil {
		t.Fatal(err)
	}
	for _, major := range []string{"21", "25"} {
		if got := jdk.Version(home, major); got != "" {
			t.Fatalf("mixed installation reported as JDK %s: %s", major, got)
		}
	}
}

func TestIncompleteTemurinUpdateKeepsWorkingJDKs(t *testing.T) {
	s := newTestService(t, nil, nil)
	writeTestJDK(t, s.cfg.JavaDir("21"), "21.0.13+9")
	writeTestJDK(t, s.cfg.JavaDir("25"), "25.0.5.1+2")

	root := t.TempDir()
	incomplete := filepath.Join(root, "jdk")
	writeTestJDK(t, incomplete, "21.0.13.1+2")
	if err := os.Remove(filepath.Join(incomplete, "bin", "javac")); err != nil {
		t.Fatal(err)
	}
	archive, err := exec.Command("tar", "-czf", "-", "-C", root, "jdk").Output()
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/v3/assets/latest/21/hotspot", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `[{"release_name":"jdk-21.0.13.1+2","binary":{"package":{"link":"https://example.com/jdk.tgz","checksum":"%x"}}}]`, sha256.Sum256(archive))
	})
	mux.HandleFunc("/jdk.tgz", func(w http.ResponseWriter, r *http.Request) { w.Write(archive) })
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	endpoint, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	in := newInstaller(s.cfg, &jobLog{})
	in.client.Transport = releaseTransport{server: endpoint}
	if _, err := in.installTemurin(toolcatalog.Recipe{Version: "21"}); err == nil || !strings.Contains(err.Error(), "java and javac") {
		t.Fatalf("incomplete update: %v", err)
	}
	for major, expected := range map[string]string{"21": "21.0.13+9", "25": "25.0.5.1+2"} {
		if got := jdk.Probe(s.cfg.JavaDir(major), major); got != expected {
			t.Fatalf("JDK %s after rejected update: got %q, want %q", major, got, expected)
		}
	}
}
