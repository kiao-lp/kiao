package process

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const harnessSupervisorCommand = "--kiao-harness-process-supervisor-v2"
const terminalSupervisorCommand = "--kiao-terminal-process-supervisor"

// SupervisedHarnessProcess owns a turn's local descendants, including tools that
// start a new session/process group. Its supervisor is a separate Linux subreaper,
// so orphaned grandchildren are adopted here rather than by PID 1. Closing the
// lifeline cancels it; a worker crash closes the same pipe in the kernel.
type SupervisedHarnessProcess struct {
	Cmd      *exec.Cmd
	Pid      int // the real CLI launcher, retained in the turn trace
	lifeline *os.File
	status   *json.Decoder
	statusR  *os.File
	Done     chan struct{}
	ExitCode int
	Err      error
	stopOnce sync.Once
}

type harnessProcessStatus struct {
	PID      int    `json:"pid,omitempty"`
	Error    string `json:"error,omitempty"`
	ExitCode int    `json:"exitCode"`
}

// StartSupervisedHarness starts the supplied command's specification. The caller
// owns its stdin/stdout/stderr files; no exec.Cmd pipe copier can delay reaping.
func StartSupervisedHarness(target *exec.Cmd) (*SupervisedHarnessProcess, error) {
	return StartSupervisedProcess(context.Background(), target)
}

// StartSupervisedProcess ties the supervised process tree to ctx, including during startup.
// Environment overrides travel on the lifeline and apply to the target alone.
func StartSupervisedProcess(ctx context.Context, target *exec.Cmd, environment ...string) (*SupervisedHarnessProcess, error) {
	return startSupervised(ctx, target, harnessSupervisorCommand, environment)
}

// StartSupervisedTerminal gives the shell its own controlling TTY for job control.
// The caller supplies the slave PTY as all three standard descriptors.
func StartSupervisedTerminal(ctx context.Context, target *exec.Cmd) (*SupervisedHarnessProcess, error) {
	return startSupervised(ctx, target, terminalSupervisorCommand, []string{"TERM=xterm-256color"})
}

func startSupervised(ctx context.Context, target *exec.Cmd, mode string, environment []string) (*SupervisedHarnessProcess, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if target.Err != nil {
		return nil, target.Err
	}
	lifeR, lifeW, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	defer lifeR.Close()
	statusR, statusW, err := os.Pipe()
	if err != nil {
		lifeW.Close()
		return nil, err
	}
	defer statusW.Close()
	// /proc/self/exe keeps using this worker even if its on-disk binary was replaced.
	args := append([]string{mode, target.Path}, target.Args[1:]...)
	cmd := exec.Command("/proc/self/exe", args...)
	cmd.Dir, cmd.Env = target.Dir, target.Env
	cmd.Stdin, cmd.Stdout, cmd.Stderr = target.Stdin, target.Stdout, target.Stderr
	cmd.ExtraFiles = []*os.File{lifeR, statusW} // supervisor-only fds 3 and 4
	// A launcher stopping the worker's process group must leave this reaper alive
	// long enough to observe the closed lifeline and clean up the harness.
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		lifeW.Close()
		statusR.Close()
		return nil, err
	}
	lifeR.Close()
	statusW.Close()
	process := &SupervisedHarnessProcess{Cmd: cmd, lifeline: lifeW,
		status: json.NewDecoder(statusR), statusR: statusR, Done: make(chan struct{})}
	stopOnCancel := context.AfterFunc(ctx, process.Stop)
	var started harnessProcessStatus
	// Only bound the local startup handshake, never the duration of a harness turn.
	deadline := time.Now().Add(10 * time.Second)
	_ = lifeW.SetWriteDeadline(deadline)
	sendErr := json.NewEncoder(lifeW).Encode(environment)
	_ = statusR.SetReadDeadline(deadline)
	err = process.status.Decode(&started)
	_ = statusR.SetReadDeadline(time.Time{})
	if err != nil || sendErr != nil || started.Error != "" || started.PID <= 0 {
		stopOnCancel()
		process.Stop()
		// Even a failed startup acknowledgement may follow a successful launch.
		// Let the supervisor clean up through its lifeline; killing it could orphan
		// descendants before the caller releases this failed turn's reservation.
		_ = cmd.Wait()
		statusR.Close()
		if ctxErr := ctx.Err(); ctxErr != nil {
			return nil, ctxErr
		}
		if started.Error != "" {
			return nil, errors.New(started.Error)
		}
		if sendErr != nil {
			return nil, fmt.Errorf("could not send the process environment: %w", sendErr)
		}
		if err == nil {
			err = errors.New("missing launcher PID")
		}
		return nil, fmt.Errorf("harness supervisor startup: %w", err)
	}
	process.Pid = started.PID
	go func() {
		defer stopOnCancel()
		process.wait()
	}()
	return process, nil
}

func (p *SupervisedHarnessProcess) Stop() {
	p.stopOnce.Do(func() { _ = p.lifeline.Close() })
}

func (p *SupervisedHarnessProcess) wait() {
	defer close(p.Done)
	defer p.statusR.Close()
	defer p.Stop()
	err := p.Cmd.Wait()
	var ended harnessProcessStatus
	if decodeErr := p.status.Decode(&ended); err != nil || decodeErr != nil {
		p.ExitCode = -1
		p.Err = fmt.Errorf("harness supervisor ended without cleanup confirmation: %w", errors.Join(err, decodeErr))
		return
	}
	p.ExitCode = ended.ExitCode
	if ended.Error != "" {
		p.Err = errors.New(ended.Error)
	}
}

// RunHarnessProcessSupervisor handles the worker's private subprocess mode. Call
// before reading server configuration (also from TestMain for self-exec tests).
func RunHarnessProcessSupervisor() bool {
	if len(os.Args) < 2 || (os.Args[1] != harnessSupervisorCommand && os.Args[1] != terminalSupervisorCommand) {
		return false
	}
	os.Exit(runHarnessProcessSupervisor(os.Args[2:], os.Args[1] == terminalSupervisorCommand))
	return true
}

func runHarnessProcessSupervisor(args []string, terminal bool) int {
	lifeline := os.NewFile(3, "harness-lifeline")
	status := os.NewFile(4, "harness-status")
	defer lifeline.Close()
	defer status.Close()
	// The harness and its tools must never inherit either end of this control wire.
	syscall.CloseOnExec(3)
	syscall.CloseOnExec(4)
	report := json.NewEncoder(status)
	fail := func(err error) int {
		_ = report.Encode(harnessProcessStatus{Error: err.Error(), ExitCode: -1})
		return 1
	}
	if len(args) == 0 {
		return fail(errors.New("missing harness command"))
	}
	// PR_SET_CHILD_SUBREAPER (linux/prctl.h). No privilege or systemd is needed.
	if _, _, errno := syscall.Syscall6(syscall.SYS_PRCTL, 36, 1, 0, 0, 0, 0); errno != 0 {
		return fail(fmt.Errorf("cannot supervise harness descendants: %w", errno))
	}
	if _, err := supervisorChildren(); err != nil {
		return fail(err)
	}
	var environment []string
	if err := json.NewDecoder(lifeline).Decode(&environment); err != nil {
		return fail(fmt.Errorf("could not read the process environment: %w", err))
	}
	ownerGone := make(chan struct{})
	go func() {
		_, _ = io.Copy(io.Discard, lifeline)
		close(ownerGone)
	}()
	cmd := exec.Command(args[0], args[1:]...)
	if len(environment) > 0 {
		cmd.Env = append(cmd.Environ(), environment...)
	}
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if terminal {
		cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true, Ctty: 0}
	}
	if err := cmd.Start(); err != nil {
		return fail(err)
	}
	// Only the launcher reads the prompt. Keeping our copy open would mask its
	// closed stdin and leave the worker blocked on a large prompt forever.
	_ = os.Stdin.Close()
	_ = report.Encode(harnessProcessStatus{PID: cmd.Process.Pid})
	rootDone := make(chan error, 1)
	go func() { rootDone <- cmd.Wait() }()
	var rootErr error
	select {
	case rootErr = <-rootDone:
	case <-ownerGone:
		_ = cmd.Process.Kill()
		rootErr = <-rootDone
	}
	// Launcher exit and cancellation have the same cleanup, independently of any
	// protocol output or pipe held open by a descendant.
	cleanupErr := reapHarnessDescendants()
	exitCode := 0
	if rootErr != nil {
		exitCode = -1
		var exitErr *exec.ExitError
		if errors.As(rootErr, &exitErr) {
			exitCode = exitErr.ExitCode()
		}
	}
	ended := harnessProcessStatus{ExitCode: exitCode}
	if cleanupErr != nil {
		ended.Error, ended.ExitCode = cleanupErr.Error(), -1
	}
	_ = report.Encode(ended)
	return 0
}

// Only enumerate this supervisor's children. As each is killed, its surviving
// descendants are adopted here, including setsid/double-fork children. Reap until
// ECHILD, rather than considering the launcher's death proof that its tools ended.
func reapHarnessDescendants() error {
	var cleanupErr error
	for {
		pid, err := syscall.Wait4(-1, nil, syscall.WNOHANG, nil)
		if errors.Is(err, syscall.ECHILD) {
			return cleanupErr
		}
		if errors.Is(err, syscall.EINTR) || pid > 0 {
			continue
		}
		var children []int
		if err == nil {
			children, err = supervisorChildren()
		}
		if err != nil {
			// A transient /proc read failure must never release a live harness.
			if cleanupErr == nil {
				fmt.Fprintf(os.Stderr, "harness descendant cleanup: %v\n", err)
			}
			cleanupErr = err
		} else {
			for _, child := range children {
				_ = syscall.Kill(child, syscall.SIGKILL)
			}
		}
		time.Sleep(time.Millisecond)
	}
}

func supervisorChildren() ([]int, error) {
	tasks, err := os.ReadDir("/proc/self/task")
	if err != nil {
		return nil, err
	}
	var children []int
	for _, task := range tasks {
		raw, err := os.ReadFile(filepath.Join("/proc/self/task", task.Name(), "children"))
		if os.IsNotExist(err) || errors.Is(err, syscall.ESRCH) { // a Go runtime thread can disappear
			continue
		}
		if err != nil {
			return nil, err
		}
		for _, field := range strings.Fields(string(raw)) {
			pid, err := strconv.Atoi(field)
			if err != nil {
				return nil, err
			}
			children = append(children, pid)
		}
	}
	return children, nil
}
