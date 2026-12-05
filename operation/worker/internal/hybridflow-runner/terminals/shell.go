package terminals

import (
	"errors"
	"io"
	"os"
	"os/exec"

	"github.com/creack/pty"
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

// OpenShell is idempotent across tabs. Every shell starts with the worker's
// environment and the DCMS root as its working directory.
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
	cmd := exec.Command("/bin/sh", "-i")
	cmd.Dir, cmd.Stdin, cmd.Stdout, cmd.Stderr = s.store.root, slave, slave, slave
	child, err := process.StartSupervisedTerminal(s.store.ctx, cmd)
	if err != nil {
		master.Close()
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
			case <-child.Done:
				return
			}
		}
	}()
	go func() {
		_, _ = io.Copy(s, master)
		child.Stop()
		<-child.Done
		s.mu.Lock()
		defer s.mu.Unlock()
		master.Close()
		s.shell = nil
		s.signalLocked()
		close(sh.done)
	}()
	return nil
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
