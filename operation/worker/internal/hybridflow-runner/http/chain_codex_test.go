package runnerhttp

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"kiao/worker/internal/hybridflow-runner/boards"
)

// Exercise the real driver, transcript and playback loop with a local JSONL producer.
func (rt *runnerTest) stubCodex(body string) {
	rt.t.Helper()
	script := "#!/bin/sh\nif [ \"$1\" = --version ]; then echo 'codex-cli 0.177.4'; exit 0; fi\n" +
		"cat >/dev/null\n" + body
	binary := filepath.Join(rt.binDir, "codex-stub")
	if err := os.WriteFile(binary, []byte(script), 0700); err != nil {
		rt.t.Fatal(err)
	}
	rt.hub.Harnesses.Set("codex", codexHarnessAt(rt.cfg, binary))
}

func codexText(phase, text string) string {
	item := map[string]string{"type": "agent_message", "text": text}
	if phase != "" {
		item["phase"] = phase
	}
	data, _ := json.Marshal(map[string]any{"type": "item.completed", "item": item})
	return string(data) + "\n"
}

func codexAttempt(events string, exit int) string {
	return fmt.Sprintf("cat <<'EVENTS'\n%sEVENTS\nexit %d\n", events, exit)
}

func useCodex(node *boards.FlowNode) {
	node.Settings.Agent, node.Settings.Model = "codex", "gpt-5.1-codex"
}

const rejectedTurn = `{"type":"turn.failed","error":{"message":"This content was flagged for possible cybersecurity risk."}}` + "\n"

func TestCodexFailureStopsBeforeShutdown(t *testing.T) {
	for _, tc := range []struct {
		name, progress, failure string
		exit                    int
		wantReason              string
	}{
		{"unphased progress", codexText("", "Checking the files."), rejectedTurn, 1, "safety"},
		{"commentary", codexText("commentary", "Checking the files."), rejectedTurn, 1, "safety"},
		{"no progress", "", rejectedTurn, 1, "safety"},
		{"failed turn with clean process exit", codexText("", "Checking the files."), rejectedTurn, 0, "safety"},
		{"process failure alone", codexText("commentary", "Checking the files."), "", 7, "exit code 7"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt := newRunnerTest(t, shutdownBoard())
			rt.editFlowNode("flow-node-1", useCodex)
			asked := rt.powersOff()
			rt.stubCodex(codexAttempt(tc.progress+tc.failure, tc.exit))

			rt.play("flow-node-1")
			rt.waitIdle()
			board := rt.board()
			first, next := board.FlowNode("flow-node-1"), board.FlowNode("flow-node-2")
			if first.Status != boards.FlowNodeStatusError || first.Run != "" || first.Chat == "" || next.Status != "" || next.Run != "" {
				t.Fatalf("task = %q, claim = %q, chat = %q, shutdown = %q", first.Status, first.Run, first.Chat, next.Status)
			}
			select {
			case <-asked:
				t.Fatal("shutdown requested after a failed turn")
			default:
			}
			if ending := rt.last().Ending; !strings.Contains(ending, tc.wantReason) {
				t.Errorf("ending = %q, want %q", ending, tc.wantReason)
			}
			records := mustMessages(t, rt.convs, first.Chat)
			if len(records) != 2 {
				t.Fatalf("got %d records, want one prompt and one reply", len(records))
			}
			reply := records[1]
			if reply.ExitCode == nil || *reply.ExitCode != tc.exit || reply.Interrupted ||
				(tc.progress != "" && reply.BlockText() != "Checking the files.") ||
				(tc.failure != "" && (reply.Terminal != "failed" || !strings.Contains(reply.EndReason, "flagged"))) ||
				(tc.failure == "" && !strings.Contains(reply.EndReason, tc.wantReason)) {
				t.Fatalf("lost failed turn details: %+v", reply)
			}
		})
	}
}

func TestCodexFailureDiscardsExportsAndForms(t *testing.T) {
	const draft = "```task-status\ndone\n```\n```output\n{\"message\":\"draft\"}\n```\n```currentWorkflow.message\ndraft\n```"
	for _, tc := range []struct {
		name, text string
		exit       int
	}{
		{"unphased exports", draft, 1},
		{"form with clean process exit", taskForm, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt := outputRunner(t)
			rt.boards.mu.Lock()
			board := rt.boards.boards[rt.handle]
			board.Workflows = []boards.Workflow{{ContextGroup: boards.ContextGroup{ID: "release"}}}
			first := board.FlowNode("flow-node-1")
			useCodex(first)
			first.Workflow = "release"
			rt.boards.mu.Unlock()
			rt.stubCodex(codexAttempt(codexText("", tc.text)+rejectedTurn, tc.exit))
			rt.play("flow-node-1")
			rt.waitIdle()

			board = rt.board()
			first = board.FlowNode("flow-node-1")
			if first.Status != boards.FlowNodeStatusError || len(first.Output) != 0 || len(board.Workflow("release").Values) != 0 ||
				board.FlowNode("flow-node-2").Status != "" || len(rt.prompts()) != 0 {
				t.Fatalf("failed task published a result or advanced: %+v", board)
			}
			reply := mustMessages(t, rt.convs, first.Chat)[1]
			if reply.Form != nil || reply.BlockText() != tc.text {
				t.Fatal("failed turn must retain its original text without opening a form")
			}
		})
	}
}

func TestCodexRecoveryAdvancesOnlyAfterSuccess(t *testing.T) {
	const reconnect = `{"type":"error","message":"stream disconnected"}` + "\n"
	const unavailable = `{"type":"turn.failed","error":{"message":"503 server error"}}` + "\n"
	for _, retry := range []bool{false, true} {
		t.Run(fmt.Sprintf("retry=%t", retry), func(t *testing.T) {
			rt := newRunnerTest(t, chainBoard("end"))
			rt.editFlowNode("flow-node-1", useCodex)
			var script string
			if retry {
				script = "if [ ! -f \"$0.retried\" ]; then\ntouch \"$0.retried\"\n" +
					codexAttempt(codexText("commentary", "Starting.")+unavailable, 1) + "fi\n"
			}
			rt.stubCodex(script + codexAttempt(reconnect+codexText("final_answer", "Finished.")+"{\"type\":\"turn.completed\"}\n", 0))

			rt.play("flow-node-1")
			rt.waitIdle()
			board := rt.board()
			first := board.FlowNode("flow-node-1")
			records := mustMessages(t, rt.convs, first.Chat)
			wantRecords := 2
			if retry {
				wantRecords = 4
			}
			if first.Status != boards.FlowNodeStatusDone || board.FlowNode("flow-node-2").Status != boards.FlowNodeStatusDone ||
				len(rt.prompts()) != 1 || len(records) != wantRecords || records[len(records)-1].BlockText() != "Finished." {
				t.Fatalf("task = %q, records = %d, successor prompts = %q", first.Status, len(records), rt.prompts())
			}
		})
	}
}
