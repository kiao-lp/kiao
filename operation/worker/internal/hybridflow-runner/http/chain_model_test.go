package runnerhttp

import (
	"kiao/worker/internal/core/access"
	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	pkgConversations "kiao/worker/internal/hybridflow-runner/conversations"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestChangingTheModelOfATaskForksItsConversation(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[{"id":"flow-node-1","title":"Review",
		"settings":{"agent":"reviewer","harness":"claude","model":"sonnet","effort":"high","permission":"bypassPermissions","folder":"/"}}]}`)
	rt.runner.Agents = stubAgents{byID: map[string]*pkgBoards.ManagedAgent{
		"reviewer": {Name: "Reviewer", Harness: "claude", Model: "opus"},
	}}
	play := func(model string) string {
		t.Helper()
		rt.editFlowNode("flow-node-1", func(node *pkgBoards.FlowNode) { node.Status = pkgBoards.FlowNodeStatusReady })
		rt.play("flow-node-1")
		rt.waitIdle()
		node := rt.board().FlowNode("flow-node-1")
		meta, err := rt.convs.Get(node.Chat)
		if err != nil || meta.AgentVersion == nil || meta.Model != model || meta.AgentVersion.ResolvedModel != model {
			t.Fatalf("task conversation = %+v (%v), want %q", meta, err, model)
		}
		return node.Chat
	}
	original := play("sonnet")
	rt.editFlowNode("flow-node-1", func(node *pkgBoards.FlowNode) { node.Settings.Model = "haiku" })
	fork := play("haiku")
	if fork == original || play("haiku") != fork {
		t.Fatalf("model change should fork once: %q -> %q", original, fork)
	}
	args := strings.Split(strings.TrimSpace(rt.invoked()), "\n")
	if models := argsAfter(t, args, "--model"); strings.Join(models, ",") != "sonnet,haiku,haiku" {
		t.Errorf("CLI models = %q, want Sonnet then Haiku on both plays", models)
	}
}

// A stale catalogue or an older conversation default must not change the model the managed
// agent names. Check the actual CLI arguments on both a new conversation and a resumed session.
func TestPlayedCodexTaskKeepsItsManagedModel(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"flow-node-1","title":"A Sol task","body":"Do a thing","settings":{"agent":"agent-sol",
		 "effort":"ultra","permission":"bypassPermissions","folder":"/"}}]}`)
	rt.runner.Agents = stubAgents{byID: map[string]*pkgBoards.ManagedAgent{
		"agent-sol": {Name: "Sol", Harness: harnessapi.HarnessCodex, Model: "gpt-6.1-sol@priority"},
	}}
	binary := filepath.Join(rt.binDir, "codex-stub")
	script := `#!/bin/sh
dir=$(dirname "$0")
printf '%s\n' "$@" >> "$dir/args.jsonl"
cat > /dev/null
printf '%s\n' '{"type":"thread.started","thread_id":"sol-session"}'
printf '%s\n' '{"type":"item.completed","item":{"id":"reply","type":"agent_message","text":"Done."}}'
printf '%s\n' '{"type":"turn.completed"}'
`
	if err := os.WriteFile(binary, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	// This stand-in advertises only GPT-5.1; catalogue membership does not gate an explicit model.
	rt.hub.Harnesses.Set(harnessapi.HarnessCodex, codexHarnessAt(rt.cfg, binary))

	var chat string
	for play := 0; play < 2; play++ {
		rt.play("flow-node-1")
		rt.waitIdle()
		node := rt.board().FlowNode("flow-node-1")
		if node.Status != pkgBoards.FlowNodeStatusDone {
			t.Fatalf("play %d: status = %q, want done", play, node.Status)
		}
		if play > 0 && node.Chat != chat {
			t.Fatalf("replay chat = %q, want %q", node.Chat, chat)
		}
		chat = node.Chat
		meta, err := rt.convs.Get(chat)
		if err != nil {
			t.Fatal(err)
		}
		if meta.Harness != harnessapi.HarnessCodex || meta.Model != "gpt-6.1-sol@priority" || meta.Effort != "ultra" {
			t.Fatalf("play %d: conversation settings = %q/%q/%q", play, meta.Harness, meta.Model, meta.Effort)
		}
		if play == 0 {
			if _, err := rt.convs.Update(chat, func(meta *pkgConversations.ConversationMeta) {
				meta.Model, meta.Effort = "gpt-5.6-sol", "low"
			}); err != nil {
				t.Fatal(err)
			}
			rt.editFlowNode("flow-node-1", func(node *pkgBoards.FlowNode) { node.Status = pkgBoards.FlowNodeStatusReady })
		}
	}

	args := strings.Split(strings.TrimSpace(rt.invoked()), "\n")
	models := argsAfter(t, args, "-m")
	if len(models) != 2 || models[0] != "gpt-6.1-sol" || models[1] != "gpt-6.1-sol" {
		t.Errorf("CLI models = %q, want Sol 6.1 on both turns", models)
	}
	if !hasArg(args, "resume") || !hasArg(args, "sol-session") {
		t.Error("the second play did not resume the first session")
	}
	for _, override := range []string{`service_tier="priority"`, `model_reasoning_effort="ultra"`} {
		if count := strings.Count(rt.invoked(), override); count != 2 {
			t.Errorf("%s sent %d times, want both turns", override, count)
		}
	}
}

func TestPlayAndResumeVibeTask(t *testing.T) {
	withVibeFixture(t)
	log := filepath.Join(t.TempDir(), "requests.jsonl")
	t.Setenv("KIAO_TEST_VIBE_LOG", log)
	rt := newRunnerTest(t, `{"flowNodes":[{"id":"review","title":"Review","body":"Review the notes",
        "settings":{"agent":"reviewer","harness":"vibe","model":"mistral-large-4-0",
        "effort":"max","permission":"bypassPermissions","folder":"/"}}]}`)
	rt.runner.Agents = stubAgents{byID: map[string]*pkgBoards.ManagedAgent{
		"reviewer": {Published: &pkgBoards.ManagedAgentVersion{AgentID: "reviewer", Name: "Reviewer", Version: "1.0.0", Harnesses: []string{"codex", "vibe"}}},
	}}
	for _, invalid := range []string{"max", "xhigh"} {
		rt.editFlowNode("review", func(node *pkgBoards.FlowNode) {
			node.Status = pkgBoards.FlowNodeStatusReady
			node.Settings.Effort = invalid
		})
		_, err := rt.runner.Play(access.Identity{User: "tester"}, rt.handle, "review", "")
		if err == nil || !strings.Contains(err.Error(), invalid) || !strings.Contains(err.Error(), "Low, Medium, High") {
			t.Fatalf("play with %q should request a supported effort, got %v", invalid, err)
		}
		node := rt.board().FlowNode("review")
		if node.Chat != "" || node.Settings.Effort != invalid || len(rt.runner.Snapshots()) != 0 {
			t.Fatalf("refused play changed task %+v", node)
		}
	}
	var session string
	for i := 0; i < 2; i++ {
		rt.editFlowNode("review", func(node *pkgBoards.FlowNode) {
			node.Status = pkgBoards.FlowNodeStatusReady
			node.Settings.Effort = "medium"
		})
		rt.play("review")
		rt.waitIdle()
		node := rt.board().FlowNode("review")
		meta, err := rt.convs.Get(node.Chat)
		if node.Status != pkgBoards.FlowNodeStatusDone || err != nil || meta.Harness != "vibe" || meta.Effort != "medium" ||
			meta.SessionID == "" || i > 0 && meta.SessionID != session {
			t.Fatalf("play %d: status=%q conversation=%+v error=%v", i, node.Status, meta, err)
		}
		session = meta.SessionID
	}
	data, err := os.ReadFile(log)
	if err != nil {
		t.Fatal(err)
	}
	for _, part := range []string{"Review the notes", `"value":"medium"`, `"value":"auto-approve"`, `"method":"session/resume"`} {
		if !strings.Contains(string(data), part) {
			t.Errorf("missing %q in ACP transcript", part)
		}
	}
	if strings.Contains(string(data), `"value":"max"`) || strings.Contains(string(data), `"value":"xhigh"`) {
		t.Error("unsupported effort sent to ACP")
	}
}
