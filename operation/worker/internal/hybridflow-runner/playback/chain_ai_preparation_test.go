package playback

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"kiao/worker/internal/core/access"
	coreconfig "kiao/worker/internal/core/config"
	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	"kiao/worker/internal/hybridflow-runner/conversations"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	harnessfaults "kiao/worker/internal/hybridflow-runner/harnesses/faults"
	"kiao/worker/internal/hybridflow-runner/turns"
)

type aiPreparationBoards struct {
	pkgBoards.BoardStore
	board   *pkgBoards.BoardContent
	events  []string
	linkErr error
}

func (b *aiPreparationBoards) Start(_, node, _ string, _ ...bool) (*pkgBoards.BoardContent, error) {
	b.events = append(b.events, "start")
	b.board.Start(node)
	return b.board, nil
}

func (b *aiPreparationBoards) Reopen(_, node, _ string) (*pkgBoards.BoardContent, error) {
	b.events = append(b.events, "reopen")
	b.board.Reopen(node)
	return b.board, nil
}

func (b *aiPreparationBoards) Chat(_, node, chat string, runID ...string) (*pkgBoards.BoardContent, error) {
	b.events = append(b.events, "link")
	if b.linkErr != nil {
		return nil, b.linkErr
	}
	if len(runID) > 0 && runID[0] != "" {
		b.board.SetExecutionChat(node, chat)
	} else {
		b.board.SetChat(node, chat)
	}
	return b.board, nil
}

type aiPreparationExecutor struct {
	TurnExecutor
	send func(turns.TurnRequest)
}

func (e aiPreparationExecutor) ExecuteTurn(_ access.Identity, req turns.TurnRequest) (*turns.Turn, *harnessfaults.TurnRefusal) {
	e.send(req)
	return nil, &harnessfaults.TurnRefusal{}
}

func (aiPreparationExecutor) RunningTurn(string) *turns.Turn               { return nil }
func (aiPreparationExecutor) HarnessRegistry() *harnessapi.HarnessRegistry { return nil }
func (aiPreparationExecutor) NotifyRegistry(map[string]any)                {}
func (aiPreparationExecutor) ConversationEvent(conversations.ConversationMeta) map[string]any {
	return nil
}

func newAIPreparationRunner(t *testing.T) *ChainRunner {
	t.Helper()
	convs, err := conversations.NewConversationStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return &ChainRunner{
		convs: convs,
		cfg:   &runnerconfig.Config{Config: &coreconfig.Config{DCMSRoot: t.TempDir(), StatePath: convs.Dir}},
	}
}

func TestPlayAIOrdersClaimAndSend(t *testing.T) {
	const description = "Complete the draft."
	for _, tc := range []struct {
		name, sessionID, prompt, notice                    string
		detached, interrupted, resume, fromChat, linkFails bool
		events                                             []string
	}{
		{name: "fresh chat after claim detaches the completed chat", detached: true, prompt: description,
			events: []string{"start", "link", "send"}},
		{name: "interrupted chat detached before the message is used", detached: true, interrupted: true, fromChat: true,
			events: []string{"start"}, notice: "The task's conversation changed before it could be resumed."},
		{name: "interrupted before session creation", interrupted: true, prompt: description,
			events: []string{"start", "send"}},
		{name: "interrupted with a session", interrupted: true, sessionID: "session", prompt: ChainRunResumePrompt,
			events: []string{"start", "send"}},
		{name: "usage limit reopens the claim even without a session", resume: true, prompt: ChainRunResumePrompt,
			events: []string{"reopen", "send"}},
		{name: "board refuses the chat link", detached: true, linkFails: true,
			events: []string{"start", "link"}, notice: "The board could not be written, so the play stops here: link failed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			runner := newAIPreparationRunner(t)
			meta, err := runner.convs.Create(conversations.ConversationMeta{Harness: "claude", SessionID: tc.sessionID})
			if err != nil {
				t.Fatal(err)
			}
			node := pkgBoards.FlowNode{
				ID: "task", Type: pkgBoards.FlowNodeTypeAI, Title: "A task", Body: description, Chat: meta.ID,
				Settings: pkgBoards.FlowNodeSettings{Agent: "claude", Model: "opus", Effort: "high"},
			}
			if tc.interrupted {
				node.Status = pkgBoards.FlowNodeStatusInterrupted
			}
			initial := &pkgBoards.BoardContent{FlowNodes: []pkgBoards.FlowNode{node}}
			if tc.detached {
				node.Status = pkgBoards.FlowNodeStatusDone
			}
			store := &aiPreparationBoards{board: &pkgBoards.BoardContent{FlowNodes: []pkgBoards.FlowNode{node}}}
			if tc.linkFails {
				store.linkErr = errors.New("link failed")
			}
			runner.Boards = store

			run := &ChainRun{Id: "run", Handle: "board"}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			runner.Hub = aiPreparationExecutor{send: func(req turns.TurnRequest) {
				store.events = append(store.events, "send")
				if req.Prompt != tc.prompt || req.ConversationID != store.board.FlowNode(node.ID).Chat ||
					req.ConversationID != run.Chat || (req.ConversationID != meta.ID) != tc.detached {
					t.Errorf("request = %+v, board chat = %q, run chat = %q", req, store.board.FlowNode(node.ID).Chat, run.Chat)
				}
				cancel()
			}}

			how := playHow{resume: tc.resume}
			if tc.fromChat {
				how.suspended = &suspendedTurn{message: &turns.TurnRequest{Prompt: "Continue from my notes."}}
			}
			out, fault := runner.playAI(ctx, run, initial, initial.FlowNode(node.ID), chainStep{chat: meta.ID, how: how})
			if out.Round != roundStop || fault != nil || run.ending != tc.notice || !reflect.DeepEqual(store.events, tc.events) {
				t.Fatalf("outcome = %+v, fault = %v, notice = %q, events = %v, want %v", out, fault, run.ending, store.events, tc.events)
			}
			if tc.fromChat && how.suspended.message == nil {
				t.Fatal("the unsent chat message was consumed")
			}
		})
	}
}

func TestRepeatableAIStartsNewSecondaryConversations(t *testing.T) {
	runner := newAIPreparationRunner(t)
	primary, err := runner.convs.Create(conversations.ConversationMeta{Harness: "claude", SessionID: "primary-session"})
	if err != nil {
		t.Fatal(err)
	}
	node := pkgBoards.FlowNode{
		ID: "task", Title: "Repeat review", Type: pkgBoards.FlowNodeTypeAI, Repeatable: true, Chat: primary.ID,
		Settings: pkgBoards.FlowNodeSettings{Agent: "claude", Model: "opus", Effort: "high"},
	}
	store := &aiPreparationBoards{board: &pkgBoards.BoardContent{FlowNodes: []pkgBoards.FlowNode{node}}}
	runner.Boards = store
	played := map[string]bool{primary.ID: true}
	for _, runID := range []string{"first", "second"} {
		initial := &pkgBoards.BoardContent{FlowNodes: []pkgBoards.FlowNode{*store.board.FlowNode(node.ID)}}
		run := &ChainRun{Id: runID, Handle: "board"}
		ctx, cancel := context.WithCancel(t.Context())
		runner.Hub = aiPreparationExecutor{send: func(req turns.TurnRequest) {
			if played[req.ConversationID] || req.ConversationID == "" {
				t.Errorf("run %s reused conversation %q", runID, req.ConversationID)
			}
			played[req.ConversationID] = true
			saved := store.board.FlowNode(node.ID)
			if saved.Chat != primary.ID || saved.ResumeChat() != req.ConversationID || run.Chat != req.ConversationID {
				t.Errorf("run %s: prompt conversation = %q, primary = %q, execution = %q", runID, req.ConversationID, saved.Chat, saved.ResumeChat())
			}
			cancel()
		}}
		runner.playAI(ctx, run, initial, initial.FlowNode(node.ID), chainStep{})
		cancel()
		store.board.SetStatus(node.ID, pkgBoards.FlowNodeStatusReady)
	}
	if held := store.board.FlowNode(node.ID); len(held.SecondaryChats) != 2 || len(played) != 3 {
		t.Fatalf("secondary conversations = %v, played = %v", held.SecondaryChats, played)
	}
}

func TestPrepareAIAttemptUsesInitialTaskAndClaimedContext(t *testing.T) {
	runner := newAIPreparationRunner(t)
	if err := os.Mkdir(filepath.Join(runner.cfg.DCMSRoot, "drafts"), 0o755); err != nil {
		t.Fatal(err)
	}
	image := filepath.Join(runner.cfg.DCMSRoot, "drafts", "draft.png")
	if err := os.WriteFile(image, []byte("image fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	version := &pkgBoards.ManagedAgentVersion{
		AgentID: "reviewer", Version: "1.0.0", Name: "Reviewer", Harness: "claude",
		Model: "opus", Instructions: "Use the pinned instructions.",
	}
	chat, err := runner.convs.Create(conversations.ConversationMeta{
		Folder: "drafts", Harness: version.Harness, Model: version.Model, AgentVersion: version,
	})
	if err != nil {
		t.Fatal(err)
	}
	initialNode := pkgBoards.FlowNode{
		ID: "task", Type: pkgBoards.FlowNodeTypeAI, Chat: chat.ID, Workflow: "initial", OutputType: "schema",
		Title: "Review", Body: "Review {{input.subject}} for {{role.editor}} in {{workflow.phase}}.\n" +
			"![draft]({{workflow.image}})\n```currentWokflow.phase\nchecking\n```",
		Settings: pkgBoards.FlowNodeSettings{
			Agent: version.AgentID, Folder: "{{workflow.folder}}", Effort: "high", Permission: "manual",
		},
	}
	schema := pkgBoards.FlowNode{
		ID: "schema", Type: "value", ValueType: "json-schema", Value: json.RawMessage(`{"type":"string"}`),
	}
	initialBoard := &pkgBoards.BoardContent{FlowNodes: []pkgBoards.FlowNode{initialNode, schema}}
	claimedNode := initialNode
	claimedNode.Body, claimedNode.Workflow, claimedNode.Settings.Folder = "An edit made during the claim.", "review", "/missing"
	claimedNode.Settings.Effort, claimedNode.Settings.Permission = "low", "bypassPermissions"
	schema.Value = json.RawMessage(`{"type":"number"}`)
	claimedBoard := &pkgBoards.BoardContent{
		FlowNodes: []pkgBoards.FlowNode{
			claimedNode, schema,
			{ID: "editor", Type: "role", RoleID: "editor", People: []string{"Alex"}},
			{ID: "previous", Status: pkgBoards.FlowNodeStatusDone, Output: json.RawMessage(`{"subject":"predecessor"}`),
				OnSuccess: pkgBoards.FlowNodeSuccess{FlowNode: initialNode.ID}},
		},
		Workflows: []pkgBoards.Workflow{{ContextGroup: pkgBoards.ContextGroup{ID: "review", Values: map[string]json.RawMessage{
			"folder": json.RawMessage(`"/drafts"`), "image": json.RawMessage(`"/drafts/draft.png"`),
			"phase": json.RawMessage(`"drafting"`),
		}}}},
	}

	catalogue := *version
	catalogue.Version, catalogue.Model, catalogue.Instructions = "2.0.0", "sonnet", "Use the new instructions."

	activationInput := json.RawMessage(`{"subject":"activation"}`)
	for _, tc := range []struct {
		subject string
		input   *json.RawMessage
	}{
		{subject: "predecessor"},
		{subject: "activation", input: &activationInput},
	} {
		t.Run(tc.subject, func(t *testing.T) {
			run := &ChainRun{Id: "run", Handle: "board"}
			step := chainStep{chat: chat.ID, input: tc.input}
			attempt, failure := runner.prepareAIAttempt(run, initialBoard, initialNode, claimedBoard, step, aiNewAttempt, publishedPlayAgent(&catalogue))
			if failure != nil {
				t.Fatalf("preparation failed: %+v", failure)
			}
			if attempt.chat != chat.ID || attempt.promptNode.Settings.Folder != "drafts" {
				t.Fatalf("prepared chat = %q, folder = %q", attempt.chat, attempt.promptNode.Settings.Folder)
			}
			req, agent, kind := runner.prepareAITurnRequest(run, attempt, nil)
			wantPrompt := "Review " + tc.subject + " for Alex in checking.\n![draft](/drafts/draft.png)"
			if !strings.HasPrefix(req.Prompt, wantPrompt) || !strings.Contains(req.Prompt, string(initialBoard.FlowNodes[1].Value)) ||
				!strings.Contains(req.Prompt, "```currentWorkflow.message") || kind != ChainRunPromptFlowNode {
				t.Errorf("prompt (%s) = %q", kind, req.Prompt)
			}
			if len(req.Images) != 1 || req.Images[0].Path != image {
				t.Errorf("images = %+v, want %s", req.Images, image)
			}
			if req.ConversationID != chat.ID || req.Model != version.Model || agent.Snapshot == nil || agent.Snapshot.Version != version.Version ||
				req.Instructions != version.Instructions || req.Effort != "high" || req.PermissionMode != "manual" {
				t.Errorf("request = %+v, agent = %+v", req, agent)
			}
			update, err := runner.exportWorkflow(run, "```currentWokflow.message\nready\n```")
			if err != nil || update == nil || update.ID != "review" ||
				string(update.Values["phase"]) != `"checking"` || string(update.Values["message"]) != `"ready"` {
				t.Fatalf("workflow export = %+v, %v", update, err)
			}
			if got := string(claimedBoard.Workflows[0].Values["phase"]); got != `"drafting"` {
				t.Errorf("claimed workflow was mutated: phase = %s", got)
			}
		})
	}
}

func TestPrepareAITurnRequestKeepsComposerPayload(t *testing.T) {
	runner := newAIPreparationRunner(t)
	chat, err := runner.convs.Create(conversations.ConversationMeta{Harness: "claude", SessionID: "session"})
	if err != nil {
		t.Fatal(err)
	}
	node := pkgBoards.FlowNode{ID: "task", Type: pkgBoards.FlowNodeTypeAI, Body: "Ignore {{input.missing}} when continuing.", Chat: chat.ID}
	board := &pkgBoards.BoardContent{FlowNodes: []pkgBoards.FlowNode{node}}
	run := &ChainRun{Id: "run", Handle: "board"}
	message := turns.TurnRequest{
		ConversationID: chat.ID, Prompt: "Continue from my notes.", Model: "chosen-model",
		Effort: "low", PermissionMode: "manual",
	}
	agent := PlayAgent{Harness: "claude", Model: "opus", Id: "reviewer", Name: "Reviewer", Instructions: "Keep reviewing."}
	suspended := &suspendedTurn{message: &message}
	step := chainStep{chat: chat.ID, how: playHow{suspended: suspended}}
	attempt, failure := runner.prepareAIAttempt(run, board, node, board, step, aiContinueSession, agent)
	if failure != nil || suspended.message == nil {
		t.Fatalf("preparation failure = %+v, message = %v", failure, suspended.message)
	}
	req, _, kind := runner.prepareAITurnRequest(run, attempt, suspended)
	want := message
	want.Instructions, want.ManagedAgent, want.AgentRef = agent.Instructions, agent.Name, agent.Id
	want.RunID, want.FlowNodeID, want.Board = run.Id, node.ID, run.Handle
	if !reflect.DeepEqual(req, want) || kind != chainRunPromptAttach || suspended.message != nil {
		t.Fatalf("request (%s) = %+v, want %+v with the message consumed", kind, req, want)
	}

	suspended.awaitMessage = true
	attempt, failure = runner.prepareAIAttempt(run, board, node, board, step, aiContinueSession, agent)
	if failure != nil {
		t.Fatalf("preparation failure = %+v", failure)
	}
	req, _, kind = runner.prepareAITurnRequest(run, attempt, suspended)
	if req.Prompt != ChainRunResumePrompt || kind != chainRunPromptAttach || attempt.fromChat {
		t.Fatalf("fallback request (%s) = %+v", kind, req)
	}
}
