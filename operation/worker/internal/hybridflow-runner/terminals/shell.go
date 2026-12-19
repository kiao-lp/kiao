package terminals

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"

	"github.com/creack/pty"

	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/filesystem"
	"kiao/worker/internal/core/process"
)

type shell struct {
	master *os.File
	input  chan string
	done   chan struct{}
}

func windowSize(cols, rows uint16) *pty.Winsize {
	return &pty.Winsize{Cols: max(1, cols), Rows: max(1, rows)}
}

// OpenShell is idempotent across tabs and retains the execution policy of the original attempt.
func (s *Session) OpenShell(cols, rows uint16) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.deleted {
		return os.ErrNotExist
	}
	if s.info.Result == "running" {
		return errors.New("the script is still running")
	}
	if s.shell != nil {
		return nil
	}
	master, slave, err := pty.Open()
	if err != nil {
		return err
	}
	defer slave.Close()
	if err := pty.Setsize(slave, windowSize(cols, rows)); err != nil {
		master.Close()
		return err
	}
	done, stop, err := s.startShell(slave)
	if err != nil {
		master.Close()
		if s.info.Result != "shell" {
			return fmt.Errorf("Log only: %w", err)
		}
		return err
	}
	sh := &shell{master: master, input: make(chan string, 32), done: make(chan struct{})}
	s.shell = sh
	s.signalLocked()
	go func() {
		for {
			select {
			case input := <-sh.input:
				if _, err := io.WriteString(master, input); err != nil {
					return
				}
			case <-done:
				return
			}
		}
	}()
	go func() {
		_, _ = io.Copy(s, master)
		stop()
		<-done
		s.mu.Lock()
		defer s.mu.Unlock()
		master.Close()
		s.shell = nil
		s.signalLocked()
		close(sh.done)
	}()
	return nil
}

func (s *Session) profileUnavailable() string {
	if s.info.ProfileRevision == "" {
		return "profile unavailable at launch"
	}
	rev, err := s.store.Containers.Revision(s.info.ContainerProfile)
	if err != nil {
		return err.Error()
	}
	if rev != s.info.ProfileRevision {
		return "the original container profile has changed"
	}
	return ""
}

func (s *Session) workingDirectory() (string, error) {
	if s.info.WorkingDirectory == nil {
		return s.store.root, nil
	}
	dir := *s.info.WorkingDirectory
	physical, err := filepath.EvalSymlinks(dir)
	if dir == "" || err != nil || physical != dir || !filesystem.IsDir(dir) {
		return "", errors.New("the original working folder is unavailable")
	}
	return dir, nil
}

func (s *Session) startShell(slave *os.File) (<-chan struct{}, func(), error) {
	dir, err := s.workingDirectory()
	if err != nil {
		return nil, nil, err
	}
	if id := s.info.ContainerProfile; id != "" {
		if s.info.ProfileRevision == "" {
			return nil, nil, errors.New("profile unavailable at launch")
		}
		child, err := s.store.Containers.Start(s.store.ctx, containerexec.Request{
			ProfileID: id, Revision: s.info.ProfileRevision, WorkingDir: dir,
			Command: []string{"/bin/sh", "-i"}, Terminal: true, Stdin: slave, Stdout: slave, Stderr: slave,
		})
		if err != nil {
			return nil, nil, fmt.Errorf("cannot apply profile %q: %w", id, err)
		}
		return child.Done(), child.Stop, nil
	}
	cmd := exec.Command("/bin/sh", "-i")
	cmd.Dir, cmd.Stdin, cmd.Stdout, cmd.Stderr = dir, slave, slave, slave
	child, err := process.StartSupervisedTerminal(s.store.ctx, cmd)
	if err != nil {
		return nil, nil, err
	}
	return child.Done, child.Stop, nil
}

func (s *Session) Input(data string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.shell == nil {
		return errors.New("open a shell to send input")
	}
	select {
	case s.shell.input <- data:
		return nil
	default:
		return errors.New("the shell input buffer is full")
	}
}

func (s *Session) Resize(cols, rows uint16) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.shell == nil {
		return nil
	}
	return pty.Setsize(s.shell.master, windowSize(cols, rows))
}
