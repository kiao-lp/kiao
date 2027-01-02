package runnerhttp

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/hybridflow-runner/assembly"
	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/conversations"
	"kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/playback"
	"kiao/worker/internal/hybridflow-runner/turns"
	"kiao/worker/internal/hybridflow-runner/turns/events"
)

const taskForm = "Choose a value.\n\n```form\n" + `{"message":"How many?","schema":{"type":"integer","minimum":1}}` + "\n```"

func TestTaskFormWaitsForValidatedAnswer(t *testing.T) {
	for _, mode := range []string{"resume", "restart", "fresh session", "dismiss", "reassigned"} {
		t.Run(mode, func(t *testing.T) {
			rt := outputRunner(t)
			rt.answers(taskForm, "Done.\n```output\n{\"message\":\"hello\"}\n```", "Received it.")
			rt.play("flow-node-1")
			suspended := rt.waitState(playback.ChainRunStateSuspended)
			first := rt.board().FlowNode("flow-node-1")
			if first.Status != boards.FlowNodeStatusInterrupted || first.Run != "" || len(first.Output) != 0 || first.Chat != suspended.Chat || len(rt.prompts()) != 1 {
				t.Fatalf("unexpected task during form: %+v", first)
			}
			if !strings.Contains(rt.invoked(), "```form") {
				t.Fatal("agent did not receive form instructions")
			}
			if mode == "restart" || mode == "reassigned" {
				// Keep the board and files, discard the live run and conversation registries.
				store, err := conversations.NewConversationStore(filepath.Join(rt.cfg.StatePath, conversations.ConversationsDirName))
				if err != nil {
					t.Fatal(err)
				}
				rt.convs = store
				rt.hub = assembly.NewEngine(rt.cfg, store)
				rt.runner = playback.NewChainRunner(rt.cfg, rt.hub, store, rt.boards, nil, nil)
				rt.hub.ChainRunner = rt.runner
				rt.hub.Harnesses.Set(harnesses.HarnessClaude, claudeHarnessAt(rt.cfg, filepath.Join(rt.binDir, "claude-stub")))
			}
			meta, err := rt.convs.Get(first.Chat)
			if err != nil || meta.PendingFormID == "" {
				t.Fatalf("missing pending form: %+v %v", meta, err)
			}
			if mode == "fresh session" {
				_, err := rt.convs.Update(meta.ID, func(meta *conversations.ConversationMeta) { meta.SessionID = "" })
				if err != nil {
					t.Fatal(err)
				}
			}
			id := access.Identity{User: "tester"}
			if _, err := rt.runner.Play(id, rt.handle, first.ID, ""); err == nil {
				t.Fatal("play skipped an open form")
			}
			if _, err := rt.runner.ResumeNow(id, suspended.ID); err == nil {
				t.Fatal("resume skipped an open form")
			}
			c := events.NewClient(codexTestConnection{}, id.User)
			defer c.Close()
			msg := turns.Command{ConversationID: meta.ID, RequestID: meta.PendingFormID, Status: "submitted", Value: json.RawMessage("0")}
			rt.hub.HandleFormReply(c, id, msg)
			msg.Value = json.RawMessage("2")
			rt.hub.HandleFormReply(c, access.Identity{User: "another"}, msg)
			if mode == "reassigned" {
				rt.editFlowNode(first.ID, func(node *boards.FlowNode) { node.Chat = "different" })
				rt.hub.HandleFormReply(c, id, msg)
				rt.waitIdle()
				if len(rt.prompts()) != 1 {
					t.Fatal("resumed a different task conversation")
				}
				return
			}
			if mode == "dismiss" {
				msg.Status, msg.Value = "dismissed", nil
			}
			rt.hub.HandleFormReply(c, id, msg)
			rt.waitIdle()
			rt.hub.HandleFormReply(c, id, msg)
			rt.waitIdle()
			expected := `{"status":"submitted","value":2}`
			if mode == "dismiss" {
				expected = `{"status":"dismissed"}`
			}
			prompts := rt.prompts()
			if len(prompts) != 3 || !strings.Contains(prompts[1], "Form response:\n"+expected) || prompts[2] != "Received: hello." {
				t.Fatalf("unexpected prompts: %q", prompts)
			}
			if mode == "fresh session" && (!strings.Contains(prompts[1], "How many?") || !strings.Contains(prompts[1], `"minimum":1`)) {
				t.Fatal("fresh session did not receive the question and schema")
			}
			board := rt.board()
			if board.FlowNode(first.ID).Chat != meta.ID || board.FlowNode("flow-node-2").Status != boards.FlowNodeStatusDone {
				t.Fatal("answer did not resume the original task and advance to the successor")
			}
			if _, err := rt.convs.PendingForm(meta.ID, msg.RequestID); err == nil {
				t.Fatal("form still open")
			}
		})
	}
}

func TestMalformedFormStopsTask(t *testing.T) {
	rt := newRunnerTest(t, chainBoard("end"))
	rt.answers(taskForm+"\n```task-status\ndone\n```", "Unexpected successor.")
	rt.play("flow-node-1")
	rt.waitIdle()
	if rt.board().FlowNode("flow-node-1").Status != boards.FlowNodeStatusError || len(rt.prompts()) != 1 {
		t.Fatal("invalid form advanced the run")
	}
}
