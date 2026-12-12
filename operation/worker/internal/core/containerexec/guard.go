package containerexec

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"
)

const guardMode = "--kiao-container-lifetime"

type guardSpec struct {
	Create    []string
	Remove    []string
	Directory string
}

type containerGuard struct {
	lifeline io.WriteCloser
	cmd      *exec.Cmd
}

// The daemon owns container processes outside the local supervisor's tree. This
// worker subprocess therefore owns create and remove. Losing the worker closes
// stdin, including when it dies while the daemon is still creating the container.
func startGuard(create, remove *exec.Cmd, dir string) (*containerGuard, string, error) {
	cmd := exec.Command("/proc/self/exe", guardMode)
	cmd.Dir, cmd.Env = create.Dir, create.Env
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	pipe, err := cmd.StdinPipe()
	if err != nil {
		return nil, "", err
	}
	ack, err := cmd.StdoutPipe()
	if err != nil {
		pipe.Close()
		return nil, "", err
	}
	if err := cmd.Start(); err != nil {
		pipe.Close()
		return nil, "", err
	}
	g := &containerGuard{lifeline: pipe, cmd: cmd}
	spec := guardSpec{Create: append([]string{create.Path}, create.Args[1:]...), Remove: append([]string{remove.Path}, remove.Args[1:]...), Directory: dir}
	if err := json.NewEncoder(pipe).Encode(spec); err != nil {
		return nil, "", errors.Join(err, g.close())
	}
	id, err := bufio.NewReader(ack).ReadString('\n')
	if err != nil {
		return nil, "", errors.Join(errors.New("Docker could not create the profile container"), g.close())
	}
	return g, id[:len(id)-1], nil
}

func (g *containerGuard) close() error {
	_ = g.lifeline.Close()
	if err := g.cmd.Wait(); err != nil {
		return errors.New("Docker container cleanup was not confirmed")
	}
	return nil
}

// RunGuard dispatches the private worker mode before application initialization.
func RunGuard() bool {
	if len(os.Args) != 2 || os.Args[1] != guardMode {
		return false
	}
	os.Exit(guardMain())
	return true
}

var containerID = regexp.MustCompile(`^[0-9a-f]{64}\n$`)

func guardMain() int {
	var spec guardSpec
	if json.NewDecoder(os.Stdin).Decode(&spec) != nil || len(spec.Create) == 0 || len(spec.Remove) == 0 {
		return 1
	}
	if !filepath.IsAbs(spec.Directory) || !strings.HasPrefix(filepath.Base(spec.Directory), controlPrefix) {
		return 1
	}
	defer os.RemoveAll(spec.Directory)
	// A vanished worker also closes the acknowledgement pipe during create.
	signal.Ignore(syscall.SIGPIPE)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	id, err := exec.CommandContext(ctx, spec.Create[0], spec.Create[1:]...).Output()
	cancel()
	if err != nil || !containerID.Match(id) {
		return 1
	}
	// Cleanup uses the daemon-assigned ID even if a duplicate name was requested.
	if _, err := os.Stdout.Write(id); err == nil {
		_, _ = io.Copy(io.Discard, os.Stdin)
	}
	ctx, cancel = context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	args := append(spec.Remove[1:], string(id[:len(id)-1]))
	if exec.CommandContext(ctx, spec.Remove[0], args...).Run() != nil {
		fmt.Fprintln(os.Stderr, "could not remove container", string(id[:len(id)-1]))
		return 1
	}
	return 0
}
