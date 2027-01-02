package containerexec

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"kiao/worker/internal/core/httpbroker"
	"kiao/worker/internal/core/process"
)

const (
	WorkspaceDir = "/workspace"
	User         = "65534:65534"
)

// Workspace carries a bind source and a command bound to the same, qualified Linux engine.
type Workspace struct {
	Source  string
	Command func(context.Context, ...string) *exec.Cmd
}

type Executor struct {
	mu     sync.Mutex
	closed bool
	active map[*Process]struct{}

	profileMu sync.Mutex

	Root            string
	StatePath       string
	PrivatePaths    []string
	ControlPath     string
	HostControlPath string
	Workspace       func(context.Context, string, ControlDirectory) (Workspace, error)
	Transports      map[string]Transport
	HTTPBroker      *httpbroker.Broker
}

type Request struct {
	ProfileID string
	// Pin the policy captured at claim time. Continuations must supply that same revision.
	Revision       string
	WorkingDir     string
	Command        []string
	Environment    []string
	Stdin          io.Reader
	Stdout, Stderr io.Writer
	Terminal       bool
	Agent          *AgentResources
}

type Process struct {
	done      chan struct{}
	cancel    context.CancelFunc
	directory string
	code      int
	err       error
}

func (p *Process) Done() <-chan struct{} { return p.done }
func (p *Process) Stop()                 { p.cancel() }
func (p *Process) Wait() (int, error)    { <-p.done; return p.code, p.err }
func (p *Process) Directory() string     { return p.directory }

// Close cancels active preparations, scripts and shells and waits for their guards.
func (e *Executor) Close() {
	if e == nil {
		return
	}
	e.mu.Lock()
	e.closed = true
	active := slices.Collect(maps.Keys(e.active))
	e.mu.Unlock()
	for _, p := range active {
		p.Stop()
	}
	for _, p := range active {
		<-p.Done()
	}
}

func (e *Executor) register(parent context.Context) (context.Context, *Process, error) {
	if e == nil {
		return nil, nil, ErrProfilesUnavailable
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.closed {
		return nil, nil, errors.New("container executor is shutting down")
	}
	ctx, cancel := context.WithCancel(parent)
	p := &Process{done: make(chan struct{}), cancel: cancel, code: -1}
	if e.active == nil {
		e.active = make(map[*Process]struct{})
	}
	e.active[p] = struct{}{}
	return ctx, p, nil
}

func (e *Executor) finish(p *Process) {
	p.Stop()
	e.mu.Lock()
	defer e.mu.Unlock()
	delete(e.active, p)
	close(p.done)
}

type invocation struct {
	Workspace
	dir          string
	user         string
	name         string
	guard        *containerGuard
	closeChannel func()
}

func (i *invocation) revoke() {
	if i.closeChannel != nil {
		i.closeChannel()
		i.closeChannel = nil
	}
}

func (i *invocation) close() error {
	i.revoke()
	var err error
	if i.guard != nil {
		err = i.guard.close()
	}
	return errors.Join(err, os.RemoveAll(i.dir))
}

// Start owns the container through Wait, including cancellation and partial startup.
func (e *Executor) Start(parent context.Context, r Request) (_ *Process, err error) {
	ctx, res, err := e.register(parent)
	if err != nil {
		return nil, err
	}
	defer func() {
		if err != nil {
			e.finish(res)
		}
	}()
	p, err := e.profileAtRevision(r.ProfileID, r.Revision)
	if err != nil {
		return nil, err
	}
	if len(r.Command) == 0 || !strings.HasPrefix(r.Command[0], "/") {
		return nil, errors.New("the container command must be an absolute executable path")
	}
	if r.Agent != nil && p.TurnTimeoutSeconds > 0 {
		lifetime := ctx
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(lifetime, time.Duration(p.TurnTimeoutSeconds)*time.Second)
		context.AfterFunc(lifetime, cancel)
	}
	env, err := p.environment(r.Environment)
	if err != nil {
		return nil, err
	}
	workspace, err := e.workingDirectory(r.WorkingDir)
	if err != nil {
		return nil, err
	}
	layout, err := workspace.layout(p)
	if err != nil {
		return nil, err
	}
	res.directory = layout.Directory
	if e.Workspace == nil {
		return nil, errors.New("the worker has no Docker launcher")
	}
	checks, err := workspace.checkMounts(ctx, layout)
	if err != nil {
		return nil, err
	}
	user, err := layout.executionUser()
	if err != nil {
		return nil, err
	}
	control, err := NewControlDirectory(workspace.root, e.ControlPath, e.HostControlPath)
	if err != nil {
		return nil, err
	}
	i := invocation{dir: control.Worker, user: user}
	defer func() {
		if err != nil {
			res.Stop()
			err = errors.Join(err, i.close())
		}
	}()
	l, err := e.Workspace(ctx, workspace.dir, control)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err != nil {
		return nil, err
	}
	if l.Command == nil || l.Source == "" {
		return nil, errors.New("incomplete Docker workspace qualification")
	}
	i.Workspace = l
	hostRoot, err := workspace.hostRoot(l.Source)
	if err != nil {
		return nil, err
	}
	mountArgs := layout.mountArgs(hostRoot)
	marker, err := bootstrapPipe(control.Worker)
	if err != nil {
		return nil, err
	}
	defer syscall.Close(marker)
	mountArgs = append(mountArgs, "--mount", BindMount(filepath.Join(control.Host, "started"), "/run/kiao/started", true))
	usesGit := slices.ContainsFunc(p.Channels, func(g Grant) bool { return g.Transport == GitSSHTransport })
	helperPath := gitHelper
	if r.Agent != nil {
		helperPath = CodexHelper
	}
	if r.Agent != nil || usesGit {
		if err := stageWorkerHelper(control.Worker); err != nil {
			return nil, err
		}
		mountArgs = append(mountArgs, "--mount", BindMount(filepath.Join(control.Host, "worker-helper"), helperPath, true))
	}
	var model string
	if r.Agent != nil {
		if r.Agent.Harness == "codex" {
			model = r.Agent.Model
		}
		mounts, err := json.Marshal(layout.mounts)
		if err != nil {
			return nil, err
		}
		env["KIAO_CODEX_MOUNTS"] = string(mounts)
		resources, err := i.prepareAgent(ctx, control.Host, hostRoot, p, r.Agent)
		if err != nil {
			return nil, err
		}
		mountArgs = append(mountArgs, resources...)
	}
	if len(p.Channels) > 0 || len(p.HTTPGrants) > 0 {
		transports := e.Transports
		if publisher, ok := transports[GHCRPushTransport].(GHCRPush); ok {
			transports = maps.Clone(transports)
			publisher.command, publisher.private = l.Command, control.Worker
			transports[GHCRPushTransport] = publisher
		}
		var broker *httpbroker.Session
		if len(p.HTTPGrants) > 0 {
			broker, err = e.HTTPBroker.Open(p.HTTPGrants, func() bool {
				_, err := e.profileAtRevision(r.ProfileID, r.Revision)
				return err == nil
			})
			if err != nil {
				return nil, err
			}
		}
		i.closeChannel, err = openExecutionChannel(ctx, control.Worker, p.Channels, transports, model, broker)
		if err != nil {
			return nil, err
		}
		mountArgs = append(mountArgs, "--mount", BindMount(filepath.Join(control.Host, "channel.sock"), channelSocket, true))
		env["KIAO_CHANNEL_SOCKET"] = channelSocket
		if usesGit {
			env["GIT_SSH_COMMAND"] = helperPath + " credential-git-ssh --channel"
			env["GIT_SSH_VARIANT"] = "ssh"
		}
	}
	if err := i.create(ctx, p.Image, layout.Directory, r, env, mountArgs, checks); err != nil {
		return nil, err
	}
	cmd := l.Command(ctx, "start", "--attach", "--interactive", i.name)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = r.Stdin, r.Stdout, r.Stderr
	var child *process.SupervisedHarnessProcess
	if r.Terminal {
		child, err = process.StartSupervisedTerminal(ctx, cmd)
	} else {
		child, err = process.StartSupervisedProcess(ctx, cmd)
	}
	if err != nil {
		return nil, err
	}
	if err := waitForBootstrap(ctx, marker, child.Done, layout.mounts, i.user); err != nil {
		res.Stop()
		<-child.Done
		return nil, err
	}
	go func() {
		defer e.finish(res)
		<-child.Done
		i.revoke()
		res.code, res.err = exitStatus(ctx, l, i.name, child)
		res.err = errors.Join(res.err, i.close())
	}()
	return res, nil
}

func (i *invocation) create(ctx context.Context, image, directory string, r Request, env map[string]string, mounts, checks []string) error {
	// The private directory has no Docker config.json. The CLI cannot inject a
	// proxy or its credentials from the worker's personal Docker configuration.
	out, err := i.Command(ctx, "--config", i.dir, "image", "inspect", "--format", "{{json (index .Config \"Volumes\")}}", image).Output()
	if err != nil || (strings.TrimSpace(string(out)) != "null" && strings.TrimSpace(string(out)) != "{}") {
		return errors.New("the profile needs a locally loaded image without implicit volumes")
	}
	args := []string{"--config", i.dir, "create", "--interactive",
		"--pull=never", "--network=none", "--ipc=none", "--cap-drop=ALL", "--security-opt=no-new-privileges",
		"--user", i.user, "--read-only", "--no-healthcheck", "--log-driver=none", "--pids-limit=256",
		"--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=64m,mode=1777", "--workdir", directory, "--entrypoint", "/bin/sh"}
	args = append(args, mounts...)
	if r.Terminal {
		args = append(args, "--tty")
		env["TERM"] = "xterm-256color"
	}
	// The caller's names and values never configure the trusted Docker client.
	// Only synthetic names appear in argv. Values may include literal newlines.
	var clientEnv []string
	var wrapper strings.Builder
	wrapper.WriteString(checkMounts + "exec /usr/bin/env -i")
	for n, key := range slices.Sorted(maps.Keys(env)) {
		wire := fmt.Sprintf("KIAO_CONTAINER_VALUE_%d", n)
		args = append(args, "--env", wire)
		clientEnv = append(clientEnv, wire+"="+env[key])
		fmt.Fprintf(&wrapper, " \"%s=$%s\"", key, wire)
	}
	wrapper.WriteString(" \"$@\"")
	args = append(args, image, "-ec", wrapper.String(), "container-command")
	args = append(args, checks...)
	args = append(args, "--")
	args = append(args, r.Command...)
	if err := ctx.Err(); err != nil {
		return err
	}
	create := i.Command(ctx, args...)
	create.Env = append(create.Env, clientEnv...)
	remove := i.Command(ctx, "rm", "--force", "--volumes")
	i.guard, i.name, err = startGuard(create, remove, i.dir)
	return err
}

// The bootstrap reports its result before the payload runs. The pipe gives
// the payload no writable host file.
func bootstrapPipe(dir string) (int, error) {
	path := filepath.Join(dir, "started")
	if err := syscall.Mkfifo(path, 0600); err != nil {
		return -1, err
	}
	if err := os.Chmod(path, 0622); err != nil {
		return -1, err
	}
	return syscall.Open(path, syscall.O_RDONLY|syscall.O_NONBLOCK|syscall.O_CLOEXEC, 0)
}

func waitForBootstrap(ctx context.Context, marker int, done <-chan struct{}, mounts []resolvedMount, user string) error {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()
	var status [64]byte
	length := 0
	for {
		settled := false
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-done:
			settled = true
		case <-ticker.C:
		}
		n, err := syscall.Read(marker, status[length:])
		if n > 0 {
			length += n
			if end := bytes.IndexByte(status[:length], '\n'); end >= 0 {
				return bootstrapResult(string(status[:end]), mounts, user)
			}
		}
		if err == syscall.EINTR {
			continue
		}
		if err != nil && err != syscall.EAGAIN {
			return err
		}
		if settled || length == len(status) {
			return bootstrapResult("", mounts, user)
		}
	}
}

func bootstrapResult(status string, mounts []resolvedMount, user string) error {
	if status == "ready" {
		return nil
	}
	// Report only known checks and configured destinations, never image output.
	check, index, _ := strings.Cut(status, " ")
	if number, err := strconv.Atoi(index); err == nil && number >= 0 && number < len(mounts) {
		target := mounts[number].Target
		uid, _, _ := strings.Cut(user, ":")
		switch check {
		case "no-stat":
			return fmt.Errorf("checking mount %q requires stat in the container image", target)
		case "no-write-tools":
			return fmt.Errorf("checking Read-write mount %q requires mktemp and rm in the container image", target)
		case "stat":
			return fmt.Errorf("stat could not inspect mount %q. Check the mount and the stat utility in the container image", target)
		case "identity":
			return fmt.Errorf("mount %q points to a different directory than the configured source. Check the Docker host path mapping", target)
		case "read":
			return fmt.Errorf("UID %s cannot read or enter mount %q. Grant that UID read and search permissions on the source directory", uid, target)
		case "write":
			return fmt.Errorf("UID %s cannot create a file in Read-write mount %q. Grant that UID write access to the source directory or select Read-only", uid, target)
		case "cleanup":
			return fmt.Errorf("UID %s cannot remove the temporary .kiao-write-* file from mount %q. Check the source directory permissions", uid, target)
		}
	}
	return errors.New("container ended before completing its startup checks. Check /bin/sh and the required tools in the container image")
}

func exitStatus(ctx context.Context, l Workspace, name string, child *process.SupervisedHarnessProcess) (int, error) {
	if err := ctx.Err(); err != nil {
		return -1, err
	}
	if child.Err != nil {
		return -1, child.Err
	}
	var state struct {
		Status, Error string
		ExitCode      int
	}
	out, err := l.Command(ctx, "inspect", "--format", "{{json .State}}", name).Output()
	if err != nil || json.Unmarshal(out, &state) != nil || state.Status != "exited" || state.Error != "" || state.ExitCode != child.ExitCode {
		return -1, errors.New("Docker did not confirm the container exit status")
	}
	return state.ExitCode, nil
}
