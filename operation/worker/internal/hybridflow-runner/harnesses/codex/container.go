package codex

import (
	"errors"
	"os"
	"strings"

	"kiao/worker/internal/core/containerexec"
	turntrace "kiao/worker/internal/hybridflow-runner/conversations/trace"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
)

func (d *CodexDriver) spawnContainer(run harnessapi.HarnessRun, options codexRun) error {
	if run.ContainerProfile == "" || run.Container == nil || run.Context == nil || run.MCPToken != "" {
		return errors.New("incomplete container Codex turn or host callback credential")
	}
	options.ignoreUserConfig = true
	if options.mcpConfig == "" {
		options.mcpConfig = "{}"
	}
	args, err := codexArgs(options)
	if err != nil {
		return err
	}
	command := append([]string{containerexec.CodexHelper, containerexec.CodexCommand, run.SessionID}, args...)
	outR, outW, err := os.Pipe()
	if err != nil {
		return err
	}
	defer outW.Close()
	errR, errW, err := os.Pipe()
	if err != nil {
		outR.Close()
		return err
	}
	defer errW.Close()
	p, err := d.cfg.Containers.Start(run.Context, containerexec.Request{
		ProfileID: run.ContainerProfile, Revision: run.ContainerRevision, WorkingDir: run.WorkingDirectory,
		Command: command, Stdin: strings.NewReader(run.Prompt), Stdout: outW, Stderr: errW, Agent: run.Container,
	})
	if err != nil {
		outR.Close()
		errR.Close()
		return notStartedCodex(err)
	}
	d.mu.Lock()
	d.container = p
	d.errDone = make(chan struct{})
	if d.stopped {
		p.Stop()
	}
	d.mu.Unlock()
	run.Trace.Exec(turntrace.TraceExec{Binary: "codex", Dir: p.Directory(), Argv: args})
	run.Trace.Note("Codex container profile " + run.ContainerProfile + " revision " + run.ContainerRevision)
	run.Trace.StreamLine(turntrace.TraceIn, run.Prompt)
	go d.readStderr(errR)
	go d.read(outR, p.Wait)
	return nil
}
