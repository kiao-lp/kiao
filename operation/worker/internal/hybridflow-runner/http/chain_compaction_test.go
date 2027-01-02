package runnerhttp

import (
	"testing"
	"testing/synctest"
	"time"

	"kiao/worker/internal/core/access"
	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	briefing "kiao/worker/internal/hybridflow-runner/harnesses/prompt"
	"kiao/worker/internal/hybridflow-runner/turns"
	turnevents "kiao/worker/internal/hybridflow-runner/turns/events"
)

func startCompactingChain(t *testing.T) (*runnerTest, *stubHarness) {
	t.Helper()
	// Advance the synctest clock to a valid 13-digit conversation timestamp.
	time.Sleep(time.Until(time.UnixMilli(1_000_000_000_000)))
	rt := newRunnerTest(t, chainBoardCompacting(pkgBoards.TransitionEnd))
	t.Cleanup(rt.hub.Shutdown)
	rt.hub.MaxTurns = 1
	harness := &stubHarness{}
	rt.hub.Harnesses.Set(harnessapi.HarnessClaude, harness)
	rt.play("flow-node-1")
	synctest.Wait()
	if driver := harness.last(); driver == nil || driver.spawnedWith().Prompt != "Do the first thing." {
		t.Fatalf("expected the first task to start: %+v", rt.last())
	}
	return rt, harness
}

// Emit the terminal event but keep the stream open until the test releases it.
func settleBeforeRelease(t *testing.T, rt *runnerTest, driver *stubDriver) func() {
	t.Helper()
	job := rt.hub.GetJob(driver.spawnedWith().Conversation)
	release := func() { driver.end.Do(func() { close(driver.events) }) }
	t.Cleanup(release)
	driver.emit(harnessapi.HarnessEvent{Kind: harnessapi.EventDone})
	synctest.Wait()
	select {
	case <-job.Settled:
	default:
		t.Fatal("the reply was not recorded before stream closure")
	}
	if rt.live() == nil || rt.hub.GetJob(job.ConversationID) != job || rt.hub.ActiveTurnCount() != 1 {
		t.Fatalf("the chain did not wait for process release: %+v", rt.last())
	}
	return release
}

func TestChainRunCompactionWaitsForProcessRelease(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		rt, harness := startCompactingChain(t)
		first := harness.last()
		chat := first.spawnedWith().Conversation
		first.text("First answer.")
		release := settleBeforeRelease(t, rt, first)
		if _, refusal := rt.hub.ExecuteTurn(access.Identity{User: "tester"}, turns.TurnRequest{
			ConversationID: chat, Prompt: "Concurrent message",
		}); refusal == nil || refusal.Code != turnevents.ErrCodeConversationBusy {
			t.Fatalf("concurrent turn = %+v, want conversation_busy", refusal)
		}
		release()
		synctest.Wait()

		compact := harness.last()
		if req := compact.spawnedWith(); req.Prompt != briefing.ChainRunCompactCommand || req.Conversation != chat {
			t.Fatalf("second request = %q in %q, want /compact in %q", req.Prompt, req.Conversation, chat)
		}
		release = settleBeforeRelease(t, rt, compact)
		if harness.last() != compact || rt.board().FlowNode("flow-node-2").Chat != "" {
			t.Fatal("the successor started before /compact released the only execution slot")
		}
		release()
		synctest.Wait()

		second := harness.last()
		if req := second.spawnedWith(); req.Prompt != "Do the second thing." || req.Conversation == "" || req.Conversation == chat {
			t.Fatalf("third request = %q in %q, want the second task in a new chat", req.Prompt, req.Conversation)
		}
		second.finish(0)
		synctest.Wait()
		if rt.live() != nil || rt.board().FlowNode("flow-node-2").Status != pkgBoards.FlowNodeStatusDone {
			t.Fatalf("the chain did not finish: %+v", rt.last())
		}
	})
}

func TestChainRunCancelsWaitBeforeCompaction(t *testing.T) {
	for _, action := range []string{"stop", "delete conversation"} {
		t.Run(action, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				rt, harness := startCompactingChain(t)
				first := harness.last()
				settleBeforeRelease(t, rt, first)
				if action == "stop" {
					rt.stop()
				} else {
					go rt.runner.ConversationGone(first.spawnedWith().Conversation)
				}
				synctest.Wait()
				if rt.live() != nil || harness.last() != first || rt.hub.ActiveTurnCount() != 1 {
					t.Fatalf("run should end while the first process still owns its slot: %+v", rt.last())
				}
				if action == "stop" && rt.board().FlowNode("flow-node-1").Status != pkgBoards.FlowNodeStatusDone {
					t.Fatal("board Stop discarded the completed reply")
				}
			})
		})
	}
}

// A driver can report a clean exit before Stop returns to the engine.
type cleanExitOnStop struct{ *stubDriver }

func (d cleanExitOnStop) Stop() {
	d.finish(0)
	synctest.Wait()
}

func TestChainRunStopsOnCompactionInterruptionOrFailure(t *testing.T) {
	for _, outcome := range []string{"stop chat", "stop run", "failed exit", "failed verdict"} {
		t.Run(outcome, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				rt, harness := startCompactingChain(t)
				first := harness.last()
				compact := &stubDriver{events: make(chan harnessapi.HarnessEvent)}
				after := &lifecycleTestHarness{driver: cleanExitOnStop{compact}}
				rt.hub.Harnesses.Set(harnessapi.HarnessClaude, after)
				first.finish(0)
				synctest.Wait()
				if !compact.spawnedWith().Compact {
					t.Fatal("the second turn was not /compact")
				}
				switch outcome {
				case "stop chat":
					if !rt.hub.StopProcess(compact.spawnedWith().Conversation, "tester") {
						t.Fatal("compaction could not be stopped")
					}
				case "stop run":
					rt.stop()
					compact.finish(0)
				case "failed exit":
					compact.finish(1)
				case "failed verdict":
					compact.emit(harnessapi.HarnessEvent{Kind: harnessapi.EventDone, Terminal: harnessapi.TerminalFailed})
					compact.end.Do(func() { close(compact.events) })
				}
				synctest.Wait()
				if outcome == "stop chat" {
					records := mustMessages(t, rt.convs, compact.spawnedWith().Conversation)
					if len(records) != 4 || !records[3].Interrupted {
						t.Fatalf("the stopped /compact turn was not recorded as interrupted: %+v", records)
					}
				}
				board := rt.board()
				if rt.live() != nil || after.fallback.last() != nil || board.FlowNode("flow-node-2").Chat != "" ||
					board.FlowNode("flow-node-1").Status != pkgBoards.FlowNodeStatusDone {
					t.Fatalf("expected the chain to end after the first task: %+v", rt.last())
				}
			})
		})
	}
}
