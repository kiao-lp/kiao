package vibe

import (
	"bufio"
	"context"
	"os"
	"os/exec"
	"strings"

	"kiao/worker/internal/core/process"
)

type vibeProcess struct {
	proc          *process.SupervisedHarnessProcess
	stdin, output *os.File
	stdout        *bufio.Scanner
}

// close stops the process tree and releases the pipes. Safe to call twice.
func (p *vibeProcess) close() {
	p.stdin.Close()
	p.proc.Stop()
	<-p.proc.Done
	p.output.Close()
}

// ACP and the app server use the same browser session policy. The supervisor
// starts its own command, so close our copies of the child pipe ends here.
func startVibe(ctx context.Context, cmd *exec.Cmd, home string) (vibeProcess, error) {
	in, writer, err := os.Pipe()
	if err != nil {
		return vibeProcess{}, err
	}
	defer in.Close()
	reader, out, err := os.Pipe()
	if err != nil {
		writer.Close()
		return vibeProcess{}, err
	}
	defer out.Close()
	cmd.Stdin, cmd.Stdout = in, out
	cmd.Env = vibeEnvironment(home)
	proc, err := process.StartSupervisedProcess(ctx, cmd)
	if err != nil {
		writer.Close()
		reader.Close()
		return vibeProcess{}, err
	}
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, 32<<10), 16<<20)
	return vibeProcess{proc: proc, stdin: writer, output: reader, stdout: scanner}, nil
}

func vibeEnvironment(home string) []string {
	var env []string
	for _, entry := range os.Environ() {
		name, _, _ := strings.Cut(entry, "=")
		if strings.HasSuffix(name, "_API_KEY") || strings.HasPrefix(name, "VIBE_") {
			continue
		}
		env = append(env, entry)
	}
	return append(env, "VIBE_HOME="+home, "VIBE_TOKEN_STORE=file", "VIBE_CLI_OIDC_ENABLED=1")
}
