package containerexec

import (
	"encoding/json"
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestMain(m *testing.M) {
	if RunGuard() {
		return
	}
	os.Exit(m.Run())
}

func TestProfilesDiscardRetiredBitbucketGrants(t *testing.T) {
	executor := &Executor{
		StatePath:  t.TempDir(),
		Transports: map[string]Transport{"http-status": HTTPStatus{}},
	}
	profile := Profile{ID: "release", Image: "sha256:" + strings.Repeat("a", 64), Channels: []Grant{
		{Operation: Operation{Transport: "bitbucket-status", Destination: "https://api.bitbucket.org", Resource: "/pullrequests/42", Method: "GET"}},
		{Operation: Operation{Transport: "http-status", Destination: "https://store.example.com", Resource: "/boards", Method: "GET"}},
	}}
	body, err := json.Marshal(profileDocument{Version: 1, Profiles: []Profile{profile}})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(executor.StatePath, ProfileFile), body, 0600); err != nil {
		t.Fatal(err)
	}
	entries, err := executor.ProfileEntries()
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Fatalf("profiles: %+v", entries)
	}
	grants := entries[0].Profile.Channels
	if len(grants) != 1 || grants[0] != profile.Channels[1] {
		t.Fatalf("profile grants: %+v", grants)
	}
	if _, err := executor.SaveProfile(profile, &entries[0].Revision); err == nil {
		t.Fatal("accepted a new grant for a retired transport")
	}
	if _, err := executor.SaveProfile(entries[0].Profile, &entries[0].Revision); err != nil {
		t.Fatal(err)
	}
}

func TestProfileRetiresHarnessAndKeepsRevision(t *testing.T) {
	executor := &Executor{StatePath: t.TempDir()}
	profile := Profile{ID: "release", Image: "sha256:" + strings.Repeat("a", 64),
		AgentHarnesses: []string{"muse", "claude", "pi"}}
	body, err := json.Marshal(profileDocument{Version: 1, Profiles: []Profile{profile}})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(executor.StatePath, ProfileFile), body, 0600); err != nil {
		t.Fatal(err)
	}

	revision := profile.revision()
	if got, err := executor.AgentRevision("claude", profile.ID); err != nil || got != revision {
		t.Fatalf("Claude profile revision = %q, %v, want %q", got, err, revision)
	}
	if _, err := executor.AgentRevision("muse", profile.ID); err == nil {
		t.Fatal("retired harness could still use the profile")
	}
	entries, err := executor.ProfileEntries()
	if err != nil || len(entries) != 1 {
		t.Fatalf("profiles = %+v, %v", entries, err)
	}
	if got := entries[0]; got.Revision != revision || !slices.Equal(got.Profile.AgentHarnesses, []string{"claude", "pi"}) {
		t.Fatalf("profile entry = %+v, want the stored revision and supported harnesses", got)
	}
	if _, err := executor.SaveProfile(profile, &revision); err == nil {
		t.Fatal("accepted a retired harness in an edited profile")
	}
	if _, err := executor.SaveProfile(entries[0].Profile, &revision); err != nil {
		t.Fatal(err)
	}
}

func TestMountsRejectPrivateStorageAndSockets(t *testing.T) {
	root := t.TempDir()
	e := &Executor{Root: root, StatePath: filepath.Join(root, "private", "state")}
	if err := os.MkdirAll(e.StatePath, 0700); err != nil {
		t.Fatal(err)
	}
	data := filepath.Join(root, "data")
	if err := os.Mkdir(data, 0755); err != nil {
		t.Fatal(err)
	}
	listener, err := net.Listen("unix", filepath.Join(data, "host.sock"))
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	if err := os.Symlink(e.StatePath, filepath.Join(root, "alias")); err != nil {
		t.Fatal(err)
	}
	w, err := e.workingDirectory(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{e.StatePath, filepath.Join(root, "alias")} {
		if _, err := e.workingDirectory(path); err == nil {
			t.Fatalf("accepted private working directory %q", path)
		}
	}
	for _, mount := range []Mount{
		{Folder: "private", Access: "ro"}, {Folder: "data", Access: "ro"}, {Folder: "alias", Access: "ro"},
		{Source: "/private", Target: "/workspace/project", Access: "ro"},
		{Source: "/alias", Target: "/workspace/project", Access: "ro"},
		{Source: "/.kiao-execution-123", Target: "/workspace/project", Access: "ro"},
	} {
		layout, err := w.layout(Profile{Mounts: []Mount{mount}})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.checkMounts(t.Context(), layout); err == nil {
			t.Errorf("accepted mount %+v", mount)
		}
	}
}

func TestExplicitWorkspaceLayout(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "project data", "src")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	mount := Mount{Source: "/project data", Target: "/workspace/code", Access: "ro"}
	if err := mount.validate("mounts.0"); err != nil {
		t.Fatalf("refused a valid DCMS source and mount target: %v", err)
	}
	for _, bad := range []Mount{
		{Source: "/.", Target: mount.Target, Access: "ro"},
		{Source: "//", Target: mount.Target, Access: "ro"},
		{Source: "/project/../private", Target: mount.Target, Access: "ro"},
		{Source: mount.Source, Target: "/workspace/../etc", Access: "ro"},
		{Folder: "other", Source: mount.Source, Target: mount.Target, Access: "ro"},
	} {
		if bad.validate("mounts.0") == nil {
			t.Errorf("accepted invalid mount %+v", bad)
		}
	}
	e := &Executor{Root: root}
	w, err := e.workingDirectory(dir)
	if err != nil {
		t.Fatal(err)
	}
	p := Profile{Mounts: []Mount{mount}}
	layout, err := w.layout(p)
	if err != nil || layout.Directory != "/workspace/code/src" {
		t.Fatalf("resolved layout %+v: %v", layout, err)
	}
	if got, err := layout.MountedPath(filepath.Join(dir, "linked.png")); err != nil || got != "/workspace/code/src/linked.png" {
		t.Fatalf("linked path %q: %v", got, err)
	}
	if _, err := layout.MountedPath(filepath.Join(root, "outside.png")); err == nil {
		t.Fatal("mapped a file outside the grants")
	}
	checks, err := w.checkMounts(t.Context(), layout)
	args := layout.mountArgs("/docker/dcms")
	if err != nil || len(args) != 2 || !strings.Contains(args[1], "source=/docker/dcms/project data,target=/workspace/code") || checks[1] != "/workspace/code" {
		t.Fatalf("unexpected bind args %v and checks %v: %v", args, checks, err)
	}
	p.Mounts = append(p.Mounts, Mount{Source: "/project data/src", Target: "/workspace/other", Access: "rw"})
	if _, err := w.layout(p); err == nil {
		t.Fatal("accepted overlapping sources with different mount permissions")
	}
}

func TestDCMSRootMountChecksPrivatePaths(t *testing.T) {
	for _, tc := range []struct {
		name, state, private, remnant string
	}{
		{name: "external storage"},
		{name: "state inside root", state: "state"},
		{name: "vault inside root", private: "vault"},
		{name: "native credential inside root", private: "auth.json"},
		{name: "old state", remnant: ".kiao-config"},
		{name: "interrupted relocation", remnant: ".kiao-config.relocating"},
		{name: "old controls", remnant: ".kiao-execution-123"},
		{name: "nested controls", remnant: "project/.kiao-execution-123"},
		{name: "nested worker state", remnant: "project/.kiao-config/state.lock"},
		{name: "legacy conversations", remnant: ".kiao/conversations"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := &Executor{Root: t.TempDir(), StatePath: t.TempDir()}
			var want string
			if tc.state != "" {
				e.StatePath = filepath.Join(e.Root, tc.state)
				want = e.StatePath
			}
			if tc.private != "" {
				want = filepath.Join(e.Root, tc.private)
				e.PrivatePaths = []string{want}
			}
			if tc.remnant != "" {
				want = "/" + tc.remnant
				if err := os.MkdirAll(filepath.Join(e.Root, tc.remnant), 0700); err != nil {
					t.Fatal(err)
				}
			}
			mount := Mount{Source: "/", Target: "/workspace/project", Access: "ro"}
			if err := mount.validate("mounts.0"); err != nil {
				t.Fatal(err)
			}
			w, err := e.workingDirectory(e.Root)
			if err != nil {
				t.Fatal(err)
			}
			layout, err := w.layout(Profile{Mounts: []Mount{mount}})
			if err != nil || layout.Directory != mount.Target {
				t.Fatalf("root layout = %+v (%v)", layout, err)
			}
			_, err = w.checkMounts(t.Context(), layout)
			if want != "" {
				if err == nil || !strings.Contains(err.Error(), want) {
					t.Fatalf("root mount diagnostic = %v, want %q", err, want)
				}
			} else if err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestExecutionControlDirectoryRejectsDCMSAlias(t *testing.T) {
	root := t.TempDir()
	inside := filepath.Join(root, "private")
	if err := os.Mkdir(inside, 0700); err != nil {
		t.Fatal(err)
	}
	alias := filepath.Join(t.TempDir(), "alias")
	if err := os.Symlink(inside, alias); err != nil {
		t.Fatal(err)
	}
	if _, err := NewControlDirectory(root, alias, ""); err == nil || !strings.Contains(err.Error(), "overlaps DCMS root") {
		t.Fatalf("control directory alias: %v", err)
	}
	if entries, err := os.ReadDir(inside); err != nil || len(entries) != 0 {
		t.Fatalf("unexpected execution files inside DCMS: %v (%v)", entries, err)
	}
}

// The owner disappears during create. The independent guard must receive the
// eventual container ID and finish cleanup despite the broken acknowledgement pipe.
func TestGuardReapsAfterOwnerLossDuringCreate(t *testing.T) {
	root := t.TempDir()
	dir, err := os.MkdirTemp(root, controlPrefix)
	if err != nil {
		t.Fatal(err)
	}
	id := strings.Repeat("a", 64)
	finished := filepath.Join(root, "removed")
	create := exec.Command("/bin/sh", "-c", `touch "$1"; while [ ! -f "$2" ]; do sleep 0.01; done; echo "$3"`, "create", filepath.Join(root, "creating"), filepath.Join(root, "release"), id)
	remove := exec.Command("/bin/sh", "-c", `printf %s "$2" > "$1"`, "remove", finished)
	// Simulate a killed owner at the same wire boundary as startGuard.
	cmd := exec.Command("/proc/self/exe", guardMode)
	life, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	ack, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer cmd.Process.Kill()
	if err := json.NewEncoder(life).Encode(guardSpec{Create: create.Args, Remove: remove.Args, Directory: dir}); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := os.Stat(filepath.Join(root, "creating")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("guard did not start create")
		}
		time.Sleep(10 * time.Millisecond)
	}
	life.Close()
	ack.Close()
	if err := os.WriteFile(filepath.Join(root, "release"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := cmd.Wait(); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(finished)
	if err != nil || string(got) != id {
		t.Fatal("guard did not remove its container")
	}
	if _, err := os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("guard retained the execution directory")
	}
}

func TestExplicitEnvironmentIsBoundToProfile(t *testing.T) {
	t.Setenv("INHERIT_ME", "first")
	t.Setenv("PRIVATE_TEST", "unlisted")
	p := Profile{InheritEnv: []string{"INHERIT_ME"}, ScriptEnv: []string{"INHERIT_ME"}}
	env, err := p.environment([]string{"INHERIT_ME=a\nb"})
	if err != nil || env["INHERIT_ME"] != "a\nb" || env["PRIVATE_TEST"] != "" {
		t.Fatal("unexpected profile environment")
	}
	if _, err := p.environment([]string{"OTHER=value"}); err == nil {
		t.Fatal("accepted undeclared variable")
	}
}
