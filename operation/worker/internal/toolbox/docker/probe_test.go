package docker

import (
	"errors"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"kiao/worker/internal/core/containerexec"
)

func TestProbeDocker(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("Docker probe requires Linux")
	}
	dir := t.TempDir()
	sock := filepath.Join(dir, "docker.sock")
	host := "unix://" + sock
	t.Setenv("DOCKER_HOST", host)
	t.Setenv("DOCKER_CONTEXT", "")
	t.Setenv("TEST_DOCKER_HOST", host)
	info, err := os.Stat(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("TEST_WORKSPACE_ID", containerexec.MountIdentity(info))
	control := containerexec.ControlDirectory{Worker: t.TempDir(), Host: "/host/private/execution"}
	info, err = os.Stat(control.Worker)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("TEST_CONTROL_ID", containerexec.MountIdentity(info))
	prepare := func() (containerexec.ControlDirectory, func(), error) { return control, nil, nil }

	if result := Probe(t.Context(), "", dir, dir, "", prepare); result.Status != ClientMissing {
		t.Fatalf("missing client: %+v", result)
	}
	bin := filepath.Join(dir, "docker")
	if result := Probe(t.Context(), bin, dir, dir, "", prepare); result.Status != DaemonUnavailable {
		t.Fatalf("missing socket: %+v", result)
	}
	listener, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()

	// Stand in for the CLI after the real socket access check. Both bind sources
	// and both identities must reach the probe on the selected engine.
	const script = `#!/bin/sh
set -eu
[ "$1" = --host ] && [ "$2" = "$TEST_DOCKER_HOST" ] && [ -z "${DOCKER_HOST:-}" ] || exit 99
case "$3" in
  version) printf 'linux 29.9.2\n'; exit 0 ;;
  run) shift 3 ;;
  *) exit 99 ;;
esac
case "$TEST_VERDICT" in
  denied) echo 'authorization denied by plugin' >&2; exit 125 ;;
  image) echo 'No such image' >&2; exit 125 ;;
  missing-directory) echo 'invalid mount config: bind source path does not exist: /host/store' >&2; exit 125 ;;
  missing-control) echo 'invalid mount config: bind source path does not exist: /host/private/execution' >&2; exit 125 ;;
esac
case " $* " in *' --privileged '*) exit 99 ;; esac
[ "$4 $5 $6 $7" = '--pull=never --network=none --cap-drop=ALL --security-opt=no-new-privileges' ] || exit 99
[ "$9 ${10}" = '--user 65534:65534' ] || exit 99
[ "${11} ${12}" = '--mount type=bind,source=/host/store,target=/workspace,bind-recursive=disabled,readonly' ] || exit 99
[ "${13} ${14}" = '--mount type=bind,source=/host/private/execution,target=/run/kiao-control,bind-recursive=disabled,readonly' ] || exit 99
[ "${15} ${16}" = '--entrypoint /bin/sh' ] || exit 99
[ "${21} ${22}" = "$TEST_WORKSPACE_ID $TEST_CONTROL_ID" ] || exit 99
case "$TEST_VERDICT" in
  wrong-directory) exit 10 ;;
  wrong-control) exit 11 ;;
esac
`
	if err := os.WriteFile(bin, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	for name, expected := range map[string]Status{
		"denied": AccessDenied, "image": ImageMissing, "wrong-directory": WorkspaceFailed, "wrong-control": ControlFailed, "ready": Ready,
		"missing-directory": WorkspaceFailed, "missing-control": ControlFailed,
	} {
		t.Run(name, func(t *testing.T) {
			t.Setenv("TEST_VERDICT", name)
			result := Probe(t.Context(), bin, dir, dir, "/host/store", prepare)
			if result.Status != expected || (result.Launcher != nil) != (expected == Ready) {
				t.Fatalf("diagnostic = %+v, want %s", result, expected)
			}
			if expected == Ready && result.WorkspaceSource != "/host/store" {
				t.Fatalf("workspace source = %q", result.WorkspaceSource)
			}
		})
	}
	t.Run("local control unavailable", func(t *testing.T) {
		failure := errors.New("the execution control directory is not writable")
		result := Probe(t.Context(), bin, dir, dir, "/host/store", func() (containerexec.ControlDirectory, func(), error) {
			return containerexec.ControlDirectory{}, nil, failure
		})
		if result.Status != ControlFailed || result.Reason != failure.Error() || result.Version != "29.9.2" {
			t.Fatalf("diagnostic for a local control failure: %+v", result)
		}
	})
}

func TestWorkspacePathsRemapSubdirectoryAndRejectSymlinkEscape(t *testing.T) {
	root := t.TempDir()
	child := filepath.Join(root, "work, with spaces")
	if err := os.Mkdir(child, 0o755); err != nil {
		t.Fatal(err)
	}
	local, source, err := workspacePaths(child, root, "/host/store")
	if err != nil || local != child || source != "/host/store/work, with spaces" {
		t.Fatalf("workspacePaths = %q, %q, %v", local, source, err)
	}
	link := filepath.Join(root, "elsewhere")
	if err := os.Symlink(t.TempDir(), link); err != nil {
		t.Fatal(err)
	}
	if _, _, err := workspacePaths(link, root, "/host/store"); err == nil {
		t.Fatal("symlink outside the mapped tree was accepted")
	}
}
