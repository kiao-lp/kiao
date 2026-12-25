// Package isolated runs the native harness driver and all its children inside the
// execution profile. Only public turn input, decisions and typed events cross stdio.
package isolated

import (
	"bufio"
	"encoding/json"
	"errors"
	"os"
	"sync"

	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/equipment"
	api "kiao/worker/internal/hybridflow-runner/harnesses"
)

const HelperCommand = "--kiao-container-harness"

type Turn struct {
	Conversation, Turn, Prompt, Instructions, DCMSRoot            string
	Model, ProfileID, Effort, PermissionMode, SessionID, ResumeAt string
	Thinking, AllowBypass, Compact, ForkSession                   bool
	RetryStalledTurns                                             bool
	Servers                                                       []equipment.MCPServer
	Images                                                        []api.HarnessImage
}

type Control struct {
	Action   string
	ID       string
	Decision api.AskDecision
	Text     string
}

type Driver struct {
	executor *containerexec.Executor
	servers  []equipment.MCPServer
	events   chan api.HarnessEvent
	proc     *containerexec.Process
	input    *os.File
	mu       sync.Mutex
}

func New(e *containerexec.Executor, servers []equipment.MCPServer) *Driver {
	return &Driver{executor: e, servers: servers, events: make(chan api.HarnessEvent)}
}

func (d *Driver) Spawn(r api.HarnessRun) error {
	if r.Container == nil || r.Context == nil || r.ContainerProfile == "" || r.MCPToken != "" || r.Pi != nil {
		return errors.New("incomplete isolated turn or host credentials")
	}
	in, writer, err := os.Pipe()
	if err != nil {
		return err
	}
	defer in.Close()
	reader, out, err := os.Pipe()
	if err != nil {
		writer.Close()
		return err
	}
	defer out.Close()
	p, err := d.executor.Start(r.Context, containerexec.Request{
		ProfileID: r.ContainerProfile, Revision: r.ContainerRevision, WorkingDir: r.WorkingDirectory,
		Agent: r.Container, Command: []string{containerexec.CodexHelper, HelperCommand, r.Container.Harness},
		Stdin: in, Stdout: out,
	})
	if err != nil {
		writer.Close()
		reader.Close()
		return err
	}
	d.proc, d.input = p, writer
	start := Turn{Conversation: r.Conversation, Turn: r.Turn, Prompt: r.Prompt, Instructions: r.Instructions, DCMSRoot: r.DCMSRoot,
		Model: r.Model, ProfileID: r.ProfileID, Effort: r.Effort, PermissionMode: r.PermissionMode, SessionID: r.SessionID, ResumeAt: r.ResumeAt,
		RetryStalledTurns: r.RetryStalledTurns,
		Thinking:          r.Thinking, AllowBypass: r.AllowBypass, Compact: r.Compact, ForkSession: r.ForkSession, Servers: d.servers, Images: r.Images}
	if err = json.NewEncoder(writer).Encode(start); err != nil {
		writer.Close()
		reader.Close()
		p.Stop()
		p.Wait()
		return errors.New("the isolated harness could not receive the turn")
	}
	go d.read(reader)
	return nil
}

func (d *Driver) read(out *os.File) {
	defer close(d.events)
	defer d.input.Close()
	defer out.Close()
	scanner := bufio.NewScanner(out)
	scanner.Buffer(make([]byte, 32<<10), 16<<20)
	var done *api.HarnessEvent
	for scanner.Scan() {
		var event api.HarnessEvent
		if json.Unmarshal(scanner.Bytes(), &event) != nil || done != nil {
			d.proc.Stop()
			break
		}
		if event.Kind == api.EventDone {
			done = &event
		} else {
			d.events <- event
		}
	}
	if scanner.Err() != nil {
		d.proc.Stop()
	}
	code, err := d.proc.Wait()
	if code != 0 || err != nil || done == nil {
		d.events <- api.HarnessEvent{Kind: api.EventFailure, Message: "The isolated harness did not complete its event stream."}
		done = &api.HarnessEvent{Kind: api.EventDone, ExitCode: 1}
	}
	d.events <- *done
}

func (d *Driver) Events() <-chan api.HarnessEvent { return d.events }
func (d *Driver) Stop()                           { d.proc.Stop() }
func (d *Driver) send(msg Control) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	return json.NewEncoder(d.input).Encode(msg)
}
func (d *Driver) Say(text string) error { return d.send(Control{Action: "say", Text: text}) }
func (d *Driver) Answer(id string, answer api.AskDecision) error {
	return d.send(Control{Action: "answer", ID: id, Decision: answer})
}
