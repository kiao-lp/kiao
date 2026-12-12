package playback

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"time"

	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/process"
	boards "kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/harnesses/protocol"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
	"kiao/worker/internal/hybridflow-runner/terminals"
)

func scriptNeedsManualPlay(node boards.FlowNode) bool {
	return node.Status == boards.FlowNodeStatusError || node.Status == boards.FlowNodeStatusInterrupted
}

func (r *ChainRunner) playSystemScript(ctx context.Context, run *ChainRun, node boards.FlowNode, values boards.NodeContext, out PlayOneOutcome) PlayOneOutcome {
	out.Round = roundStop
	if r.stopping(run) || ctx.Err() != nil {
		return out
	}
	if node.Type != boards.FlowNodeTypeSystemScript || node.Run != run.Id || !node.Runnable() {
		r.say(run, runstate.NoticeWarning, fmt.Sprintf("“%s” changed while it was being started.", out.Title))
		return out
	}

	var revision string
	var profileErr error
	if node.ContainerProfile != "" {
		revision, profileErr = r.cfg.Containers.Revision(node.ContainerProfile)
	}
	directory := r.cfg.DCMSRoot
	var recordedDirectory *string
	var err error
	if node.WorkingFolder != "" {
		folder, folderErr := r.resolveTaskFolder(node.WorkingFolder, values)
		directory, err = folder.AbsolutePath, folderErr
		recordedDirectory = new(directory)
	}
	terminal := r.startScriptTerminal(run, node, revision, recordedDirectory, values.Board)
	timeout := time.Duration(node.TimeoutSeconds) * time.Second
	scriptCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	go func() {
		select {
		case <-run.waking():
			cancel()
		case <-scriptCtx.Done():
		}
	}()

	var environment, secrets []string
	if err == nil {
		environment, secrets, err = resolveScriptEnvironment(node.Environment, values, r.cfg.Credentials)
	}
	// Prefer the longest credential if several share a prefix.
	slices.SortFunc(secrets, func(a, b string) int { return len(b) - len(a) })
	stdout, stderr := scriptStream{secrets: secrets}, scriptStream{secrets: secrets}
	if terminal != nil {
		stdout.terminal, stderr.terminal = terminal, terminal
	}
	var code int
	if err == nil {
		switch {
		case profileErr != nil:
			err = profileErr
		case node.ContainerProfile != "":
			// The source is streamed after create. The script itself starts with stdin at EOF.
			var child *containerexec.Process
			child, err = r.cfg.Containers.Start(scriptCtx, containerexec.Request{
				ProfileID: node.ContainerProfile, Revision: revision, WorkingDir: directory,
				Command:     []string{"/bin/sh", "-ec", `(umask 077; /bin/cat > /tmp/system-script.sh); exec /bin/sh /tmp/system-script.sh </dev/null`},
				Environment: environment, Stdin: strings.NewReader(node.Script), Stdout: &stdout, Stderr: &stderr,
			})
			if err == nil {
				code, err = child.Wait()
			}
		default:
			code, err = executeSystemScript(scriptCtx, directory, node.Script, environment, &stdout, &stderr)
		}
	}
	if scriptCtx.Err() != nil {
		err = scriptCtx.Err()
	}
	stdout.emit(nil, true)
	stderr.emit(nil, true)
	log := runstate.SystemScriptLogDto{
		At: protocol.NowConversationTime(), FlowNode: node.ID,
		Stdout: stdout.text(), Stderr: stderr.text(),
		StdoutTruncated: stdout.truncated(), StderrTruncated: stderr.truncated(),
	}
	switch {
	case r.stopping(run) || ctx.Err() != nil || errors.Is(err, context.Canceled):
		log.Result = "cancelled"
	case errors.Is(err, context.DeadlineExceeded):
		log.Result, log.Error = "timed-out", fmt.Sprintf("exceeded its %s timeout", timeout)
	case err != nil:
		details := []byte(err.Error())
		maskScriptOutput(details, secrets, true)
		log.Result, log.Error = "failed", string(details)
	default:
		log.Result, log.ExitCode = "exited", &code
		out.nextID = scriptSuccessor(node, code)
		if code != 0 && out.nextID == "" {
			log.Error = fmt.Sprintf("exited with code %d and has no matching route", code)
		}
	}
	if terminal != nil {
		log.TerminalID = terminal.Info().ID
		if err := errors.Join(stdout.writeErr, stderr.writeErr, terminal.Finish(log.Result, log.ExitCode, log.Error)); err != nil {
			r.say(run, runstate.NoticeWarning, "Could not save the script terminal: "+err.Error())
		}
		r.notifyTerminal(terminal.Info(), false)
	}
	r.runLogs.script(run.Id, log)
	if log.Result == "cancelled" {
		return out
	}
	if log.Error == "" {
		output := json.RawMessage(fmt.Sprintf(`{"exitCode":%d}`, code))
		return r.completeAutomatic(run, node.ID, output, out)
	}
	r.say(run, runstate.NoticeError, fmt.Sprintf("“%s” %s.", node.Title, log.Error))
	r.fail(run, node.ID)
	return out
}

func (r *ChainRunner) startScriptTerminal(run *ChainRun, node boards.FlowNode, revision string, directory *string, board *boards.Board) *terminals.Session {
	if r.Terminals == nil {
		return nil
	}
	info := terminals.Info{RunID: run.Id, RunName: run.Name, BoardID: run.Handle, FlowNodeID: node.ID, Title: node.Title,
		ContainerProfile: node.ContainerProfile, ProfileRevision: revision, WorkingDirectory: directory}
	if board != nil {
		info.BoardName = board.Name
	}
	session, err := r.Terminals.Create(info)
	if err != nil {
		r.say(run, runstate.NoticeWarning, "Could not create the script terminal: "+err.Error())
		return nil
	}
	r.notifyTerminal(session.Info(), true)
	return session
}

func (r *ChainRunner) notifyTerminal(info terminals.Info, created bool) {
	if r.Hub != nil {
		r.Hub.NotifyRegistry(map[string]any{"type": "terminal_session", "session": info, "created": created})
	}
}

func scriptSuccessor(node boards.FlowNode, code int) string {
	for _, route := range node.Routes {
		if routedCode, err := strconv.Atoi(strings.TrimSpace(route.Condition)); err == nil && routedCode == code {
			return route.FlowNode
		}
	}
	if code == 0 && len(node.Routes) == 0 && len(node.OnSuccess.FlowNodes) == 1 {
		return node.OnSuccess.FlowNodes[0]
	}
	return ""
}

func executeSystemScript(ctx context.Context, folder, source string, environment []string, stdout, stderr io.Writer) (int, error) {
	// A private script file preserves multiline source and leaves the script's stdin at EOF.
	file, err := os.CreateTemp("", "kiao-system-script-*.sh")
	if err != nil {
		return -1, fmt.Errorf("could not create the script file: %w", err)
	}
	defer os.Remove(file.Name())
	_, writeErr := file.WriteString(source)
	if err := errors.Join(writeErr, file.Close()); err != nil {
		return -1, fmt.Errorf("could not write the script: %w", err)
	}
	cmd := exec.Command("/bin/sh", file.Name())
	cmd.Dir, cmd.Stdout, cmd.Stderr = folder, stdout, stderr
	child, err := process.StartSupervisedProcess(ctx, cmd, environment...)
	if err != nil {
		return -1, fmt.Errorf("could not start the script: %w", err)
	}
	<-child.Done
	if err := ctx.Err(); err != nil {
		return -1, err
	}
	if child.Err != nil {
		return -1, child.Err
	}
	if child.ExitCode < 0 {
		return -1, errors.New("was terminated by a signal")
	}
	return child.ExitCode, nil
}
