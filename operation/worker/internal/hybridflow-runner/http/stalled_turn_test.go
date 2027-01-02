package runnerhttp

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/hybridflow-runner/assembly"
	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/conversations"
	"kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/playback"
	"kiao/worker/internal/hybridflow-runner/turns"
)

func TestStalledTurnResumesOnceInTheSameSession(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		// Conversation IDs require a 13-digit millisecond timestamp.
		time.Sleep(time.Until(time.UnixMilli(1_000_000_000_000)))
		store, cfg := newTurnRegistry(t)
		hub := assembly.NewEngine(cfg, store)
		defer hub.Shutdown()
		stub := &stubHarness{}
		hub.Harnesses.Set("codex", stub)
		meta, err := store.Create(conversations.ConversationMeta{Harness: "codex", Model: "model", Effort: "low", PermissionMode: "manual"})
		if err != nil {
			t.Fatal(err)
		}
		start := func(prompt string) *turns.Turn {
			t.Helper()
			job, refusal := hub.ExecuteTurn(access.Identity{}, turns.TurnRequest{ConversationID: meta.ID, Prompt: prompt})
			if refusal != nil {
				t.Fatal(refusal)
			}
			synctest.Wait()
			return job
		}
		job := start("initial")
		first := stub.last()
		if err := hub.Harnesses.SaveRetryPreferences("codex", harnesses.RetryPreferences{RetryStalledTurns: true}); err != nil {
			t.Fatal(err)
		}
		time.Sleep(20 * time.Minute)
		if first.wasStopped() || first.spawnedWith().RetryStalledTurns {
			t.Fatal("an opt-in during an existing turn affected that turn")
		}
		first.finish(0)
		<-job.Settled
		synctest.Wait()

		job = start("continue")
		driver := stub.last()
		driver.session("thread")
		driver.text("Before retry.")
		driver.emit(harnesses.HarnessEvent{Kind: harnesses.EventUsage, Usage: &harnesses.TurnUsage{InputTokens: 20}})
		driver.emit(harnesses.HarnessEvent{Kind: harnesses.EventQueue, Queue: []harnesses.HarnessQueuedMessage{{ID: "first", State: "delivered"}}})
		driver.emit(harnesses.HarnessEvent{Kind: harnesses.EventFailure, Message: "Transient failure"})
		driver.ask(&harnesses.HarnessAsk{ID: "permission", Tool: "Read"})
		driver.ask(&harnesses.HarnessAsk{ID: "write", Tool: "Write"})
		time.Sleep(10 * time.Minute)
		hub.CancelPermission(job, "permission")
		time.Sleep(12 * time.Minute)
		if driver.wasStopped() {
			t.Fatal("pending approval timed out")
		}
		hub.CancelPermission(job, "write")
		time.Sleep(7 * time.Minute)
		driver.spawnedWith().Activity.Signal()
		time.Sleep(7 * time.Minute)
		if driver.wasStopped() {
			t.Fatal("raw progress failed to reset the wait")
		}
		time.Sleep(time.Minute)
		synctest.Wait()
		second := stub.last()
		retry := second.spawnedWith()
		if !driver.wasStopped() || second == driver || job.Harness() != second ||
			retry.Prompt != harnesses.BlockedResumePrompt || retry.SessionID != "thread" || retry.Turn != job.TurnID ||
			retry.Model != "model" || retry.ForkSession || retry.ResumeAt != "" || retry.PermissionMode != "manual" {
			t.Fatal("retry did not continue the same turn and session")
		}
		second.session("thread")
		second.text("After retry.")
		second.emit(harnesses.HarnessEvent{Kind: harnesses.EventQueue, Queue: []harnesses.HarnessQueuedMessage{{ID: "second", State: "delivered"}}})
		for _, tokens := range []int64{5, 10} {
			second.emit(harnesses.HarnessEvent{Kind: harnesses.EventUsage, Usage: &harnesses.TurnUsage{InputTokens: tokens}})
		}
		second.finish(0)
		<-job.Settled
		synctest.Wait()
		records, err := store.Messages(meta.ID)
		if err != nil || len(records) != 4 {
			t.Fatalf("want one user and one assistant record per turn, got %d (%v)", len(records), err)
		}
		reply := records[3]
		if len(reply.Queue) != 2 || reply.Queue[0].ID != "first" || reply.Queue[1].ID != "second" {
			t.Fatalf("queue history = %+v", reply.Queue)
		}
		if reply.Usage == nil || reply.Usage.InputTokens != 30 || len(reply.Blocks) != 2 ||
			reply.Blocks[0].Text != "Before retry." || reply.Blocks[1].Text != "After retry." ||
			reply.EndReason != "" || reply.Interrupted || *reply.ExitCode != 0 || job.LastFailure() != "" {
			t.Fatalf("recovered reply = %+v", reply)
		}

		beforeSession := start("another request")
		initial := stub.last()
		time.Sleep(8 * time.Minute)
		synctest.Wait()
		repeated := stub.last().spawnedWith()
		if !initial.wasStopped() || repeated.Prompt != initial.spawnedWith().Prompt || repeated.SessionID != "thread" {
			t.Fatal("a launch stalled before the session announcement lost its input")
		}
		stub.last().session("thread")
		stub.last().finish(0)
		<-beforeSession.Settled
		synctest.Wait()

		compact := start("/compact")
		time.Sleep(10 * time.Minute)
		if stub.last().spawnedWith().RetryStalledTurns || stub.last().wasStopped() {
			t.Fatal("compaction was subject to retries")
		}
		stub.last().finish(0)
		<-compact.Settled
		synctest.Wait()
		stopped := start("stop")
		active := stub.last()
		hub.StopProcess(meta.ID, "owner")
		time.Sleep(20 * time.Minute)
		if interrupted, _ := stopped.Outcome(); !interrupted || stub.last() != active {
			t.Fatal("explicit stop triggered a retry")
		}
	})
}

// Exercise the native protocols through shutdown, session persistence and relaunch.
func TestStalledTurnResumesNativeSession(t *testing.T) {
	check := func(t *testing.T, hub *turns.Engine, store *conversations.ConversationStore, meta conversations.ConversationMeta, prompt, want string) {
		t.Helper()
		defer hub.Shutdown()
		hub.StallTimeout = 500 * time.Millisecond
		if err := hub.Harnesses.SaveRetryPreferences(meta.Harness, harnesses.RetryPreferences{RetryStalledTurns: true}); err != nil {
			t.Fatal(err)
		}
		job, refused := hub.ExecuteTurn(access.Identity{}, turns.TurnRequest{ConversationID: meta.ID, Prompt: prompt})
		if refused != nil {
			t.Fatal(refused)
		}
		select {
		case <-job.Settled:
		case <-time.After(10 * time.Second):
			t.Fatal("retry failed to settle")
		}
		records := mustMessages(t, store, meta.ID)
		if len(records) != 2 || records[1].Interrupted || records[1].ExitCode == nil || *records[1].ExitCode != 0 ||
			!strings.Contains(records[1].BlockText(), want) {
			t.Fatalf("expected a single successful reply after resuming, got %+v", records)
		}
	}

	t.Run("Pi", func(t *testing.T) {
		cfg, _, store, meta := piTestSetup(t, "")
		check(t, assembly.NewEngine(cfg, store), store, meta, "wait for follow-up", harnesses.BlockedResumePrompt)
	})
	t.Run("Vibe", func(t *testing.T) {
		store, cfg := newTurnRegistry(t)
		bin, err := filepath.Abs("../harnesses/vibe/testdata")
		if err != nil {
			t.Fatal(err)
		}
		t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
		t.Setenv("VIBE_HOME", t.TempDir())
		t.Setenv("MISTRAL_API_KEY", "")
		meta, err := store.Create(conversations.ConversationMeta{
			Harness: harnesses.HarnessVibe, Model: "mistral-large-4-0", PermissionMode: "manual", Effort: "high", Thinking: true,
		})
		if err != nil {
			t.Fatal(err)
		}
		check(t, assembly.NewEngine(cfg, store), store, meta, "wait for stop", "Vibe resumed")
	})
	t.Run("Codex", func(t *testing.T) {
		store, cfg := newTurnRegistry(t)
		meta, err := store.Create(conversations.ConversationMeta{
			Harness: harnesses.HarnessCodex, Model: "gpt-5.1-codex", PermissionMode: "bypassPermissions", Effort: "high",
		})
		if err != nil {
			t.Fatal(err)
		}
		binary := filepath.Join(t.TempDir(), "codex-stub")
		script := `#!/bin/sh
cat >/dev/null
printf '%s\n' '{"type":"thread.started","thread_id":"retry-thread"}'
case "$*" in
  *" resume "*" retry-thread -")
    printf '%s\n' '{"type":"item.completed","item":{"id":"reply","type":"agent_message","text":"Codex resumed"}}'
    printf '%s\n' '{"type":"turn.completed"}' ;;
  *) exec sleep 60 ;;
esac
`
		if err := os.WriteFile(binary, []byte(script), 0o755); err != nil {
			t.Fatal(err)
		}
		hub := assembly.NewEngine(cfg, store)
		hub.Harnesses.Set(meta.Harness, codexHarnessAt(cfg, binary))
		check(t, hub, store, meta, "wait", "Codex resumed")
	})
}

func TestChainRunBoundsStalledTurnRecovery(t *testing.T) {
	for _, success := range []bool{true, false} {
		name := "stalled fork"
		if success {
			name = "successful fork"
		}
		t.Run(name, func(t *testing.T) {
			rt := newRunnerTest(t, chainBoard(boards.TransitionEnd))
			defer rt.hub.Shutdown()
			rt.hub.StallTimeout = 150 * time.Millisecond
			if err := rt.hub.Harnesses.SaveRetryPreferences("claude", harnesses.RetryPreferences{RetryStalledTurns: true}); err != nil {
				t.Fatal(err)
			}
			partial, _, _ := strings.Cut(rt.textEvents("Partial work"), `{"type":"result"`)
			if success {
				rt.answers(partial, partial, "Finished in the fork.")
			} else {
				rt.answers(partial)
			}
			rt.play("flow-node-1")
			rt.waitIdle()
			flowNode := rt.board().FlowNode("flow-node-1")
			fork, err := rt.convs.Get(flowNode.Chat)
			if err != nil || fork.ForkedFrom == "" {
				t.Fatalf("task did not move to its recovery fork: %+v (%v)", fork, err)
			}
			original, err := rt.convs.Messages(fork.ForkedFrom)
			if err != nil || len(original) != 2 || original[1].Terminal != harnesses.TerminalStalled || len(original[1].Blocks) != 2 {
				t.Fatalf("original transcript = %+v (%v)", original, err)
			}
			prompts := rt.prompts()
			wantLast, wantStatus := harnesses.BlockedResumePrompt, boards.FlowNodeStatusError
			if success {
				wantLast, wantStatus = "Do the second thing.", boards.FlowNodeStatusDone
			}
			if len(prompts) != 4 || prompts[1] != harnesses.BlockedResumePrompt || prompts[3] != wantLast ||
				!strings.Contains(prompts[2], playback.ChainRunBlockedForkPrompt) || flowNode.Status != wantStatus {
				t.Fatalf("status = %q, prompts = %q", flowNode.Status, prompts)
			}
		})
	}
}
