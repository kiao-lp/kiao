package runnerhttp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"kiao/worker/internal/core/access"
	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/playback"
)

const outputSchemaID = "11111111-1111-1111-1111-111111111111"

func outputRunner(t *testing.T) *runnerTest {
	t.Helper()
	rt := newRunnerTest(t, chainBoard("end"))
	rt.boards.mu.Lock()
	first := rt.boards.boards[rt.handle].FlowNode("flow-node-1")
	first.OutputType = outputSchemaID
	rt.boards.boards[rt.handle].FlowNode("flow-node-2").Body = "Received: {{input.message}}."
	rt.boards.boards["schemas"] = &pkgBoards.BoardContent{FlowNodes: []pkgBoards.FlowNode{
		{ID: outputSchemaID, Type: "value", ValueType: "json-schema", Value: json.RawMessage(`{"type":"object","properties":{"message":{"type":"string"}},"required":["message"]}`)},
	}}
	rt.boards.mu.Unlock()
	return rt
}

func TestChainExportsOutputToSuccessorWithoutChatHandover(t *testing.T) {
	rt := outputRunner(t)
	rt.editFlowNode("flow-node-2", func(node *pkgBoards.FlowNode) { node.Title = "Process {{input.message}}" })
	rt.answers("Done.\n```output\n{\"message\":\"hello\"}\n```", "Received it.")
	rt.play("flow-node-1")
	rt.waitIdle()
	board := rt.board()
	if string(board.FlowNode("flow-node-1").Output) != `{"message":"hello"}` {
		t.Fatal("output not saved")
	}
	successor := board.FlowNode("flow-node-2")
	if successor.Status != pkgBoards.FlowNodeStatusDone {
		t.Fatal("successor did not finish")
	}
	chat, err := rt.convs.Get(successor.Chat)
	if err != nil {
		t.Fatal(err)
	}
	if chat.Title != "Process hello" {
		t.Errorf("successor conversation title = %q, want %q", chat.Title, "Process hello")
	}
	prompts := rt.prompts()
	if len(prompts) != 2 || !strings.Contains(prompts[0], "```output") || !strings.Contains(prompts[0], `"required":["message"]`) || prompts[1] != "Received: hello." {
		t.Fatalf("prompts = %q", prompts)
	}
}

func TestAIReplyChoosesTaskStatus(t *testing.T) {
	const output = `{"message":"hello"}`
	const exports = "\n\n```output\n" + output + "\n```\n\n```currentWorkflow.message\nupdated\n```"
	for _, tc := range []struct {
		name, reply, status, ending string
	}{
		{"done", "Completed.\n\n```task-status\ndone\n```" + exports, pkgBoards.FlowNodeStatusDone, ""},
		{"blocked", "Waiting for access.\n\n```task-status\nBlocked\n```", pkgBoards.FlowNodeStatusBlocked, "as blocked"},
		{"error", "Verification failed.\n\n```task-status\nerror\n```" + exports, pkgBoards.FlowNodeStatusError, "as error"},
		{"unsupported status", "```task-status\nready\n```" + exports, pkgBoards.FlowNodeStatusError, "invalid status directive"},
		{"duplicate status", "```task-status\ndone\n```\n\n```task-status\nblocked\n```" + exports, pkgBoards.FlowNodeStatusError, "invalid status directive"},
		{"incomplete block", exports + "\n\n```task-status\nblocked", pkgBoards.FlowNodeStatusError, "invalid status directive"},
		{"quoted example", "````markdown\n```task-status\nblocked\n```\n````" + exports, pkgBoards.FlowNodeStatusDone, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt := outputRunner(t)
			rt.boards.mu.Lock()
			board := rt.boards.boards[rt.handle]
			board.Workflows = []pkgBoards.Workflow{{ContextGroup: pkgBoards.ContextGroup{ID: "release"}}}
			board.FlowNode("flow-node-1").Workflow = "release"
			rt.boards.mu.Unlock()

			rt.answers(rt.blockEvents("Progress.\n\n```task-status\nblocked\n```", tc.reply), "Received it.")
			rt.play("flow-node-1")
			rt.waitIdle()
			board = rt.board()
			task, successor := board.FlowNode("flow-node-1"), board.FlowNode("flow-node-2")
			if task.Status != tc.status || task.Run != "" || task.Chat == "" {
				t.Fatalf("settled task = %+v, want status %q with chat and released claim", task, tc.status)
			}
			if rt.last().CanResumeWithPrompt != (tc.status == pkgBoards.FlowNodeStatusError) {
				t.Fatalf("unexpected resume choice for %q", tc.status)
			}
			if !strings.Contains(rt.invoked(), "```task-status\nblocked\n```") {
				t.Fatal("the agent did not receive task status instructions")
			}
			prompts := rt.prompts()
			values := board.Workflow("release").Values
			if tc.status == pkgBoards.FlowNodeStatusDone {
				if len(prompts) != 2 || prompts[1] != "Received: hello." || successor.Status != pkgBoards.FlowNodeStatusDone ||
					string(task.Output) != output || string(values["message"]) != `"updated"` {
					t.Fatalf("successor = %+v, prompts = %q, result = %s, workflow values = %v", successor, prompts, task.Output, values)
				}
				return
			}
			if len(prompts) != 1 || successor.Status != "" || len(task.Output) != 0 || len(values) != 0 {
				t.Fatalf("successor = %+v, prompts = %q, result = %s, workflow values = %v", successor, prompts, task.Output, values)
			}
			if runs := rt.runner.Snapshots(); len(runs) != 1 || !strings.Contains(runs[0].Ending, tc.ending) {
				t.Fatalf("expected ending with %q, got %+v", tc.ending, runs)
			}
		})
	}
}

func TestWorkflowValuesAcrossTasksAndIndependentPlays(t *testing.T) {
	rt := outputRunner(t)
	const workflowID = "editorial"
	rt.boards.mu.Lock()
	board := rt.boards.boards[rt.handle]
	board.Workflows = []pkgBoards.Workflow{{ContextGroup: pkgBoards.ContextGroup{ID: workflowID, Name: "Editorial"}}, {ContextGroup: pkgBoards.ContextGroup{ID: "other", Name: "Other"}}}
	first, second := board.FlowNode("flow-node-1"), board.FlowNode("flow-node-2")
	first.Workflow, second.Workflow = workflowID, workflowID
	first.Body = "```currentWokflow.message\nauthored\n```\n```currentWokflow.étape\nreview\n```\n" +
		"Read {{workflow.message}} in {{workflow.name}} ({{workflow.id}})."
	second.Body = "Received {{input.message}}, {{workflow.message}}, and {{workflow.detail.ids.0}} for {{workflow.étape}}. Send to {{role.editors}}."
	disconnected := *second
	disconnected.ID, disconnected.Body = "disconnected", "Stored message: {{workflow.message}}"
	other := disconnected
	other.ID, other.Workflow = "isolated", "other"
	board.FlowNodes = append(board.FlowNodes, disconnected, other, pkgBoards.FlowNode{
		ID: "editors", Type: "role", RoleID: "editors", People: []string{`"Alex Rivera" <alex@example.com>`, "Sam Lee"},
	})
	rt.boards.mu.Unlock()

	rt.answers("```output\n{\"message\":\"ordinary\"}\n```\n```currentWorkflow.message\nhow are you?\n```\n"+
		"```currentWokflow.detail\n{\"ids\":[9007199254740993]}\n```", "Received it.")
	rt.play("flow-node-1")
	rt.waitIdle()
	rt.play("disconnected")
	rt.waitIdle()
	if _, err := rt.runner.Play(access.Identity{User: "tester"}, rt.handle, "isolated", ""); err == nil || !strings.Contains(err.Error(), "workflow.message") {
		t.Fatalf("isolated task refusal = %v", err)
	}

	prompts := rt.prompts()
	if len(prompts) != 3 {
		t.Fatalf("prompts = %q", prompts)
	}
	if !strings.HasPrefix(prompts[0], "Read authored in Editorial (editorial).") ||
		strings.Contains(prompts[0], `"étape":"review"`) {
		t.Fatalf("producer prompt = %q", prompts[0])
	}
	if !strings.HasPrefix(prompts[1], `Received ordinary, how are you?, and 9007199254740993 for review. Send to "Alex Rivera" <alex@example.com>, Sam Lee.`) ||
		!strings.HasPrefix(prompts[2], "Stored message: how are you?") || strings.Contains(prompts[2], "9007199254740993") {
		t.Fatalf("consumer prompts = %q", prompts[1:])
	}
	board = rt.board()
	if board.FlowNode("isolated").Status != "" || len(board.Workflow("other").Values) != 0 {
		t.Fatal("the other workflow could read the shared values")
	}
}

func TestWorkflowPromptIncludesWholeObjectOnlyOnRequest(t *testing.T) {
	rt := newRunnerTest(t, chainBoard("end"))
	rt.boards.mu.Lock()
	board := rt.boards.boards[rt.handle]
	board.Workflows = []pkgBoards.Workflow{{ContextGroup: pkgBoards.ContextGroup{ID: "release", Name: "Release workflow",
		Values: map[string]json.RawMessage{"revision": json.RawMessage(`"abc123"`)}},
	}}
	first, second := board.FlowNode("flow-node-1"), board.FlowNode("flow-node-2")
	first.Workflow, second.Workflow = "release", "release"
	const legacyReferences = "{{currentWorkflow.revision}} / {{currentWokflow.revision}}"
	second.Body = "Snapshot: {{workflow}}. " + legacyReferences
	rt.boards.mu.Unlock()

	rt.play("flow-node-1")
	rt.waitIdle()

	prompts := rt.prompts()
	if len(prompts) != 2 {
		t.Fatalf("prompts = %q", prompts)
	}
	if strings.Contains(prompts[0], "Release workflow") || strings.Contains(prompts[0], "abc123") ||
		!strings.Contains(prompts[0], "```currentWorkflow.message") {
		t.Errorf("prompt without workflow references = %q", prompts[0])
	}
	const snapshot = `{"id":"release","name":"Release workflow","revision":"abc123"}`
	if !strings.HasPrefix(prompts[1], "Snapshot: "+snapshot+". "+legacyReferences) || strings.Count(prompts[1], snapshot) != 1 {
		t.Errorf("prompt with an explicit workflow reference = %q", prompts[1])
	}
}

func TestWorkflowValuesReadOnlyAndFinalMessage(t *testing.T) {
	for _, test := range []struct {
		name, final, status string
	}{
		{"progress is discarded", "Done.", pkgBoards.FlowNodeStatusDone},
		{"reserved field is refused", "```currentWokflow.name\nRenamed\n```", pkgBoards.FlowNodeStatusError},
		{"incomplete block is refused", "```currentWokflow.message\npartial", pkgBoards.FlowNodeStatusError},
	} {
		t.Run(test.name, func(t *testing.T) {
			rt := newRunnerTest(t, chainBoard("end"))
			rt.boards.mu.Lock()
			board := rt.boards.boards[rt.handle]
			board.Workflows = []pkgBoards.Workflow{{ContextGroup: pkgBoards.ContextGroup{ID: "workflow", Name: "Workflow"}}}
			node := board.FlowNode("flow-node-1")
			node.Workflow, node.OnSuccess.FlowNode = "workflow", ""
			rt.boards.mu.Unlock()
			rt.answers(rt.blockEvents("```currentWokflow.draft\nuncommitted\n```", test.final))
			rt.play(node.ID)
			rt.waitIdle()
			board = rt.board()
			if board.FlowNode(node.ID).Status != test.status || len(board.Workflow("workflow").Values) != 0 {
				t.Fatalf("task status = %q, workflow = %+v", board.FlowNode(node.ID).Status, board.Workflows)
			}
		})
	}
}

func TestInvalidOutputStopsTheChain(t *testing.T) {
	for _, message := range []string{"No export.", "```output\n{\n```", "```output\n{\"message\":false}\n```"} {
		t.Run(message, func(t *testing.T) {
			rt := outputRunner(t)
			rt.boards.mu.Lock()
			board := rt.boards.boards[rt.handle]
			board.Workflows = []pkgBoards.Workflow{{ContextGroup: pkgBoards.ContextGroup{ID: "release", Name: "Release"}}}
			board.FlowNode("flow-node-1").Workflow = "release"
			rt.boards.mu.Unlock()
			rt.answers(message + "\n```currentWokflow.message\nuncommitted\n```")
			rt.play("flow-node-1")
			rt.waitIdle()
			board = rt.board()
			first := board.FlowNode("flow-node-1")
			if first.Status != pkgBoards.FlowNodeStatusError || len(first.Output) > 0 {
				t.Fatalf("first = %+v", first)
			}
			if len(board.Workflow("release").Values) > 0 {
				t.Fatal("a failed task updated its workflow")
			}
			if len(rt.prompts()) != 1 {
				t.Fatalf("successor ran: %q", rt.prompts())
			}
		})
	}
}

func TestOutputComesFromFinalMessageOnly(t *testing.T) {
	rt := outputRunner(t)
	rt.answers(rt.blockEvents("```output\n{\"message\":\"draft\"}\n```", "Finished without an export."))
	rt.play("flow-node-1")
	rt.waitIdle()
	if node := rt.board().FlowNode("flow-node-1"); node.Status != pkgBoards.FlowNodeStatusError || len(node.Output) > 0 {
		t.Fatalf("draft exported: %+v", node)
	}
}

func TestCodexTaskExportsOnlyTheFinalAnswer(t *testing.T) {
	const output = "```output\n{\"message\":\"published\"}\n```"
	const workflow = "```currentWorkflow.message\n"
	for _, tc := range []struct {
		name, answerPhase, status string
	}{
		{"final answer before a tool and commentary", "final_answer", pkgBoards.FlowNodeStatusDone},
		{"partial answer without a final answer", "partial_answer", pkgBoards.FlowNodeStatusError},
		{"unphased answer before commentary", "", pkgBoards.FlowNodeStatusDone},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt := outputRunner(t)
			rt.boards.mu.Lock()
			board := rt.boards.boards[rt.handle]
			board.Workflows = []pkgBoards.Workflow{{ContextGroup: pkgBoards.ContextGroup{ID: "release"}}}
			first := board.FlowNode("flow-node-1")
			useCodex(first)
			first.Workflow = "release"
			rt.boards.mu.Unlock()

			events := codexText(tc.answerPhase, output+"\n"+workflow+"published\n```")
			if tc.answerPhase == "final_answer" {
				events += `{"type":"item.completed","item":{"id":"item_1","type":"command_execution","command":"true","exit_code":0,"status":"completed"}}` + "\n"
			}
			events += codexText("commentary", "Progress.\n```task-status\nblocked\n```\n"+workflow+"draft\n```")
			rt.stubCodex(codexAttempt(events, 0))
			rt.play("flow-node-1")
			rt.waitIdle()

			board = rt.board()
			first = board.FlowNode("flow-node-1")
			if first.Status != tc.status {
				t.Fatalf("Codex task status = %q, want %q", first.Status, tc.status)
			}
			values := board.Workflow("release").Values
			if tc.status == pkgBoards.FlowNodeStatusDone {
				if string(first.Output) != `{"message":"published"}` || string(values["message"]) != `"published"` ||
					board.FlowNode("flow-node-2").Status != pkgBoards.FlowNodeStatusDone {
					t.Fatalf("Codex export = %s, workflow values = %v, successor = %+v", first.Output, values, board.FlowNode("flow-node-2"))
				}
			} else if len(first.Output) != 0 || len(values) != 0 {
				t.Fatalf("partial answer exported %s and %v", first.Output, values)
			}
		})
	}
}

func TestPlayRefusesMissingInputBeforeStarting(t *testing.T) {
	rt := outputRunner(t)
	const id = "flow-node-2"
	check, err := rt.runner.CheckCard(context.Background(), rt.handle, id, playback.CardCheckRequest{})
	if err != nil || !strings.Contains(check.PlayRefusal, "predecessor has no successful output") {
		t.Fatalf("card check = %+v, %v", check, err)
	}
	service := &Service{chainRunner: rt.runner}
	sent := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/hybridflow-runner/chain-runs/play",
		strings.NewReader(`{"path":"major","flowNodeId":"flow-node-2"}`))
	service.HandlePlayChainRun(sent, request)
	if sent.Code != http.StatusBadRequest || !strings.Contains(sent.Body.String(), check.PlayRefusal) {
		t.Fatalf("play = %d %s", sent.Code, sent.Body)
	}
	if node := rt.board().FlowNode(id); node.Status != "" || node.Run != "" || node.Chat != "" {
		t.Fatalf("play changed the refused task: %+v", node)
	}
	if len(rt.runner.Snapshots()) != 0 || len(rt.prompts()) != 0 {
		t.Fatal("play created a run or sent a turn for an invalid task")
	}
}

func TestChainStopsBeforeClaimingTaskWithMissingContext(t *testing.T) {
	for _, mode := range []string{"end", "continue"} {
		t.Run(mode, func(t *testing.T) {
			rt := outputRunner(t)
			rt.editFlowNode("flow-node-1", func(node *pkgBoards.FlowNode) { node.OnSuccess.Mode = mode })
			rt.editFlowNode("flow-node-2", func(node *pkgBoards.FlowNode) {
				node.Body = "Review {{input.message}} in {{context.phase}}."
				node.Status, node.Chat, node.Output = pkgBoards.FlowNodeStatusDone, "previous-review", json.RawMessage(`"saved"`)
			})
			rt.answers("```output\n{\"message\":\"hello\"}\n```")
			rt.play("flow-node-1")
			rt.waitIdle()

			if task := rt.board().FlowNode("flow-node-2"); task.Status != pkgBoards.FlowNodeStatusDone ||
				task.Run != "" || task.Chat != "previous-review" || string(task.Output) != `"saved"` {
				t.Fatalf("chain changed the invalid successor: %+v", task)
			}
			if prompts := rt.prompts(); len(prompts) != 1 {
				t.Fatalf("prompts = %q", prompts)
			}
			if runs := rt.runner.Snapshots(); len(runs) != 1 || !strings.Contains(runs[0].Ending, "context.phase") {
				t.Fatalf("missing reference was not reported: %+v", runs)
			}
		})
	}
}

func TestSchedulerPassesStructuredOutput(t *testing.T) {
	rt := outputRunner(t)
	rt.boards.mu.Lock()
	board := rt.boards.boards[rt.handle]
	board.FlowNode("flow-node-1").OnSuccess.FlowNode = "wait"
	board.FlowNodes = append(board.FlowNodes, pkgBoards.FlowNode{
		ID: "wait", Title: "Wait", Type: pkgBoards.FlowNodeTypeScheduler, Duration: "{{input.delayMs}}ms",
		InputType: outputSchemaID, OutputType: outputSchemaID,
		OnSuccess: pkgBoards.FlowNodeSuccess{FlowNode: "flow-node-2"},
	})
	rt.boards.mu.Unlock()
	const input = `{"message":"hello","delayMs":1}`
	rt.answers("```output\n"+input+"\n```", "Received it.")
	rt.play("flow-node-1")
	rt.waitIdle()
	if got := string(rt.board().FlowNode("wait").Output); got != input {
		t.Fatalf("scheduler output = %s", got)
	}
	if prompts := rt.prompts(); len(prompts) != 2 || prompts[1] != "Received: hello." {
		t.Fatalf("prompts = %q", prompts)
	}
}

func TestSchedulerResolvesAndValidatesDatetimeReferences(t *testing.T) {
	for _, tc := range []struct{ value, status, successorStatus string }{
		{"03:00", pkgBoards.FlowNodeStatusDone, pkgBoards.FlowNodeStatusTodo},
		{"03:00Z", pkgBoards.FlowNodeStatusError, ""},
	} {
		t.Run(tc.status, func(t *testing.T) {
			const expression = "{{role.date}}T{{workflow.schedule}}"
			rt := newRunnerTest(t, `{
				"flowNodes":[
					{"id":"date","type":"role","roleId":"date","people":["2020-01-01"]},
					{"id":"wait","type":"scheduler","workflow":"release","at":"`+expression+`",
					 "onSuccess":{"flowNode":"after"}},
					{"id":"after","type":"human","title":"Publish"}
				],
				"workflows":[{"id":"release","values":{"schedule":"`+tc.value+`"}}]
			}`)
			rt.play("wait")
			rt.waitIdle()
			board := rt.board()
			if wait := board.FlowNode("wait"); wait.Status != tc.status || wait.At != expression {
				t.Errorf("Scheduler = %+v", wait)
			}
			if after := board.FlowNode("after"); after.Status != tc.successorStatus {
				t.Errorf("successor status = %q, want %q", after.Status, tc.successorStatus)
			}
		})
	}
}

func TestTaskFolderReferencesInAIChains(t *testing.T) {
	for _, tc := range []struct{ name, mode, folder, expression, status string }{
		{"continue in the same folder", "continue", "corpora", "{{role.taskFolder}}", pkgBoards.FlowNodeStatusDone},
		{"stop a handoff to a different folder", "continue", "units", "{{input.folder}}", ""},
		{"start an independent chat in a different folder", "end", "units", "{{input.folder}}", pkgBoards.FlowNodeStatusDone},
		{"stop before claiming a task with an unresolved folder", "end", "units", "{{input.missing}}", ""},
		{"refuse an empty resolved folder", "end", "", "{{input.folder}}", pkgBoards.FlowNodeStatusError},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt := outputRunner(t)
			mustMkdir(t, rt.root, "corpora")
			mustMkdir(t, rt.root, "units")
			rt.boards.mu.Lock()
			board := rt.boards.boards[rt.handle]
			board.Workflows = []pkgBoards.Workflow{{ContextGroup: pkgBoards.ContextGroup{ID: "release", Values: map[string]json.RawMessage{"folder": json.RawMessage(`"/corpora"`)}}}}
			first, second := board.FlowNode("flow-node-1"), board.FlowNode("flow-node-2")
			first.Workflow, first.Settings.Folder = "release", "{{workflow.folder}}"
			first.OnSuccess.Mode = tc.mode
			second.Settings.Folder = tc.expression
			board.FlowNodes = append(board.FlowNodes, pkgBoards.FlowNode{
				ID: "folder", Type: "role", RoleID: "taskFolder", People: []string{"corpora"},
			})
			rt.boards.mu.Unlock()
			rt.answers("```output\n{\"message\":\"hello\",\"folder\":\""+tc.folder+"\"}\n```", "Received it.")
			rt.play(first.ID)
			rt.waitIdle()
			board = rt.board()
			second = board.FlowNode(second.ID)
			if second.Status != tc.status || second.Settings.Folder != tc.expression {
				t.Fatalf("second task status = %q, folder = %q", second.Status, second.Settings.Folder)
			}
			if tc.status == pkgBoards.FlowNodeStatusDone {
				conversation, err := rt.convs.Get(second.Chat)
				if err != nil || conversation.Folder != tc.folder {
					t.Fatalf("conversation = %+v, %v", conversation, err)
				}
			} else if len(rt.prompts()) != 1 {
				t.Fatalf("started the second task without a usable folder: %q", rt.prompts())
			}
		})
	}
}

func TestMissingOutputSchemaDoesNotSpendATurn(t *testing.T) {
	rt := outputRunner(t)
	rt.boards.mu.Lock()
	delete(rt.boards.boards, "schemas")
	rt.boards.mu.Unlock()
	rt.play("flow-node-1")
	rt.waitIdle()
	if len(rt.prompts()) != 0 || rt.board().FlowNode("flow-node-1").Status != pkgBoards.FlowNodeStatusError {
		t.Fatal("missing schema did not refuse the turn")
	}
}
