// Package docker probes the Linux Docker endpoint used by the worker's trusted launcher.
package docker

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"kiao/worker/internal/core/containerexec"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"
)

const (
	ComponentID   = "docker-engine"
	Workspace     = containerexec.WorkspaceDir
	ProbeUser     = containerexec.User
	HostRootEnv   = "KIAO_WORKER_DOCKER_HOST_ROOT"
	probeImage    = "docker.io/library/alpine@sha256:fd791d74b68913cbb027c6546007b3f0d3bc45125f797758156952bc2d6daf40"
	probeTimeout  = 8 * time.Second
	cleanupPeriod = 2 * time.Second
)

type Status string

const (
	Unsupported       Status = "unsupported"
	ClientMissing     Status = "client-missing"
	DaemonUnavailable Status = "daemon-unavailable"
	AccessDenied      Status = "access-denied"
	ImageMissing      Status = "image-missing"
	WorkspaceFailed   Status = "workspace-failed"
	ControlFailed     Status = "control-failed"
	ProbeFailed       Status = "probe-failed"
	Ready             Status = "ready"
)

type Diagnostic struct {
	Status  Status
	Reason  string
	Version string
	// Set only after a successful probe for this working directory.
	WorkspaceSource string
	Launcher        *Launcher
}

// Launcher pins the client and Unix endpoint tested under the worker's identity.
type Launcher struct {
	binary string
	host   string
}

// Command builds a Docker CLI command for the trusted launcher. Its options must come
// from the launcher, independently of the command and environment provided by a script.
func (l *Launcher) Command(ctx context.Context, args ...string) *exec.Cmd {
	cmd := command(ctx, l.binary, append([]string{"--host", l.host}, args...)...)
	for i := len(cmd.Env) - 1; i >= 0; i-- {
		key, _, _ := strings.Cut(cmd.Env[i], "=")
		switch key {
		case "DOCKER_CONTEXT", "DOCKER_HOST", "DOCKER_TLS", "DOCKER_TLS_VERIFY":
			cmd.Env = append(cmd.Env[:i], cmd.Env[i+1:]...)
		}
	}
	return cmd
}

func command(ctx context.Context, binary string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, binary, args...)
	cmd.Dir = "/"
	cmd.Env = os.Environ()
	cmd.WaitDelay = time.Second
	return cmd
}

// Probe checks the working directory and an empty control directory using the worker's credentials.
// hostRoot, when supplied, names the Docker daemon's path to the worker's DCMS root.
// prepareControl runs once the engine responds and may return a cleanup function for a check-only directory.
func Probe(ctx context.Context, binary, workingDir, dcmsRoot, hostRoot string, prepareControl func() (containerexec.ControlDirectory, func(), error)) Diagnostic {
	if runtime.GOOS != "linux" {
		return Diagnostic{Status: Unsupported, Reason: "This Docker runtime requires a Linux worker."}
	}
	if binary == "" {
		return Diagnostic{Status: ClientMissing, Reason: "Install Docker Engine on the Linux host and put its Docker client on the worker's PATH. For rootless Docker, configure the user service and socket for the worker account."}
	}
	ctx, cancel := context.WithTimeout(ctx, probeTimeout)
	defer cancel()
	host, err := dockerHost(ctx, binary)
	if err != nil {
		return Diagnostic{Status: ProbeFailed, Reason: "The Docker client could not resolve its context. Check the worker's Docker configuration or set DOCKER_HOST to the local Unix socket."}
	}
	socket, unix := strings.CutPrefix(host, "unix://")
	if !unix || !filepath.IsAbs(socket) {
		return Diagnostic{Status: Unsupported, Reason: "Set DOCKER_HOST or the worker's Docker context to a local Unix socket."}
	}
	conn, err := (&net.Dialer{}).DialContext(ctx, "unix", socket)
	if err != nil {
		switch {
		case errors.Is(err, os.ErrPermission):
			return Diagnostic{Status: AccessDenied, Reason: socketAccessHint}
		case errors.Is(err, os.ErrNotExist), errors.Is(err, syscall.ECONNREFUSED):
			return Diagnostic{Status: DaemonUnavailable, Reason: daemonHint}
		default:
			return Diagnostic{Status: ProbeFailed, Reason: "The worker could not connect to the Docker Unix socket. Check the configured socket path and daemon."}
		}
	}
	_ = conn.Close()
	launcher := &Launcher{binary: binary, host: host}
	version, err := launcher.Command(ctx, "version", "--format", "{{.Server.Os}} {{.Server.Version}}").Output()
	if err != nil {
		return engineFailure(err, "The Docker client could not query the engine. Check its API compatibility and daemon configuration.")
	}
	osName, engineVersion, _ := strings.Cut(strings.TrimSpace(string(version)), " ")
	if osName != "linux" || engineVersion == "" {
		return Diagnostic{Status: Unsupported, Reason: "Select a Docker Engine running Linux containers."}
	}
	control, cleanup, err := prepareControl()
	if cleanup != nil {
		defer cleanup()
	}
	if err != nil {
		return Diagnostic{Status: ControlFailed, Reason: err.Error(), Version: engineVersion}
	}
	result := launcher.probeMounts(ctx, workingDir, dcmsRoot, hostRoot, control)
	result.Version = engineVersion
	return result
}

func (l *Launcher) probeMounts(ctx context.Context, workingDir, dcmsRoot, hostRoot string, control containerexec.ControlDirectory) Diagnostic {
	local, source, err := workspacePaths(workingDir, dcmsRoot, hostRoot)
	if err != nil {
		return Diagnostic{Status: WorkspaceFailed, Reason: workspaceHint}
	}

	info, err := os.Stat(local)
	if err != nil || !info.IsDir() {
		return Diagnostic{Status: WorkspaceFailed, Reason: workspaceHint}
	}
	container := "kiao-docker-probe-" + strings.ToLower(rand.Text())
	args := []string{"run", "--rm", "--name", container, "--pull=never", "--network=none",
		"--cap-drop=ALL", "--security-opt=no-new-privileges", "--read-only", "--user", ProbeUser,
		"--mount", containerexec.BindMount(source, Workspace, true)}
	workspaceID := containerexec.MountIdentity(info)
	// Qualify the empty per-execution directory before staging any resources.
	info, err = os.Stat(control.Worker)
	if err != nil || !info.IsDir() {
		return controlFailure(control)
	}
	args = append(args, "--mount", containerexec.BindMount(control.Host, "/run/kiao-control", true),
		"--entrypoint", "/bin/sh", probeImage, "-ec", checkProbeMounts, "docker-probe", workspaceID, containerexec.MountIdentity(info))
	_, err = l.Command(ctx, args...).Output()
	if err != nil {
		if ctx.Err() != nil {
			cleanup, stop := context.WithTimeout(context.WithoutCancel(ctx), cleanupPeriod)
			_ = l.Command(cleanup, "rm", "-f", container).Run()
			stop()
			return Diagnostic{Status: ProbeFailed, Reason: "The Docker test launch took too long. Check the engine and try again."}
		}
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			stderr := string(exit.Stderr)
			message := strings.ToLower(stderr)
			_, bindError, missingBind := strings.Cut(stderr, "bind source path does not exist: ")
			bindSource, _, _ := strings.Cut(bindError, "\n")
			switch {
			case strings.Contains(message, "no such image"):
				return Diagnostic{Status: ImageMissing, Reason: fmt.Sprintf("On the Docker host, load the test image into the engine used by the worker. Run docker pull %s", probeImage)}
			case exit.ExitCode() == 11, missingBind && strings.TrimSpace(bindSource) == control.Host:
				return controlFailure(control)
			case exit.ExitCode() == 10, missingBind:
				return Diagnostic{Status: WorkspaceFailed, Reason: workspaceHint}
			}
		}
		return engineFailure(err, "The engine did not complete the non-privileged test launch. Check the daemon and its container launch policy.")
	}
	return Diagnostic{
		Status: Ready, Reason: "The worker launched a test container and verified both the DCMS and private execution control mounts.",
		WorkspaceSource: source, Launcher: l,
	}
}

// This probe qualifies the bind sources. Profile startup tests access using
// the identity that will run the command.
const checkProbeMounts = `test "$(stat -c '%d:%i' /workspace)" = "$1" || exit 10
test "$(stat -c '%d:%i' /run/kiao-control)" = "$2" || exit 11`

func controlFailure(control containerexec.ControlDirectory) Diagnostic {
	return Diagnostic{Status: ControlFailed, Reason: fmt.Sprintf(
		"Docker cannot bind the worker's execution control directory %q from %q. Bind-mount a private directory from the Docker host into the worker and set %s on the worker and %s to the corresponding host path.",
		filepath.Dir(control.Worker), filepath.Dir(control.Host), containerexec.ControlPathEnv, containerexec.HostControlPathEnv)}
}

const (
	daemonHint       = "The worker cannot reach the Docker socket. Check that Docker is running on the Linux host. If KIAO runs in a container, recreate it with the host socket mounted and DOCKER_HOST set."
	socketAccessHint = "The worker's account cannot access this Docker operation. Check the socket owner/group and daemon authorization. For rootless Docker, use the socket of the account running the daemon. Restart the worker after changing group membership."
	workspaceHint    = "The test container could not verify the directory mounted at /workspace. If the worker is containerized, bind-mount the working tree and set " + HostRootEnv + " to its absolute path on the Docker host."
)

func dockerHost(ctx context.Context, binary string) (string, error) {
	if host := os.Getenv("DOCKER_HOST"); host != "" && os.Getenv("DOCKER_CONTEXT") == "" {
		return host, nil
	}
	host, err := command(ctx, binary, "context", "inspect", "--format", "{{.Endpoints.docker.Host}}").Output()
	return strings.TrimSpace(string(host)), err
}

func engineFailure(err error, fallback string) Diagnostic {
	var exit *exec.ExitError
	if !errors.As(err, &exit) {
		return Diagnostic{Status: ProbeFailed, Reason: fallback}
	}
	message := strings.ToLower(string(exit.Stderr))
	switch {
	case strings.Contains(message, "permission denied"), strings.Contains(message, "access denied"), strings.Contains(message, "authorization denied"), strings.Contains(message, "unauthorized"), strings.Contains(message, "forbidden"):
		return Diagnostic{Status: AccessDenied, Reason: socketAccessHint}
	case strings.Contains(message, "cannot connect to the docker daemon"), strings.Contains(message, "connection refused"):
		return Diagnostic{Status: DaemonUnavailable, Reason: daemonHint}
	default:
		return Diagnostic{Status: ProbeFailed, Reason: fallback}
	}
}

func workspacePaths(workingDir, dcmsRoot, hostRoot string) (local, source string, err error) {
	if workingDir == "" {
		return "", "", errors.New("no working directory")
	}
	local, err = filepath.Abs(workingDir)
	if err != nil {
		return "", "", err
	}
	local, err = filepath.EvalSymlinks(local)
	if err != nil || hostRoot == "" {
		return local, local, err
	}
	root, err := filepath.Abs(dcmsRoot)
	if err != nil {
		return "", "", err
	}
	root, err = filepath.EvalSymlinks(root)
	if err != nil {
		return "", "", err
	}
	rel, err := filepath.Rel(root, local)
	if err != nil || !filepath.IsLocal(rel) || !filepath.IsAbs(hostRoot) {
		return "", "", errors.New("working directory is outside the configured host mapping")
	}
	return local, filepath.Join(hostRoot, rel), nil
}
