package runnerhttp

import (
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/core/http"
	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/playback"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
)

// Hold a terminal notification after its state is visible, while the loop still owns the run.
type terminalNotificationGate struct {
	playback.TurnExecutor
	state   string
	reached chan struct{}
	release chan struct{}
	held    atomic.Bool
}

func (g *terminalNotificationGate) NotifyRegistry(frame map[string]any) {
	if runs, ok := frame["runs"].([]*runstate.HarnessChainRunDto); ok {
		for _, run := range runs {
			if run.State == g.state && g.held.CompareAndSwap(false, true) {
				close(g.reached)
				<-g.release
			}
		}
	}
	g.TurnExecutor.NotifyRegistry(frame)
}

func TestChainReactivationWaitsForPreviousExecution(t *testing.T) {
	for _, resume := range []bool{false, true} {
		for _, invalidate := range []bool{false, true} {
			name := map[bool]string{false: "restart", true: "resume"}[resume]
			if invalidate {
				name += "/changed-while-waiting"
			}
			t.Run(name, func(t *testing.T) {
				synctest.Test(t, func(t *testing.T) {
					testChainReactivation(t, resume, invalidate)
				})
			})
		}
	}
}

func testChainReactivation(t *testing.T, resume, invalidate bool) {
	board := `{"flowNodes":[{"id":"first","title":"First","type":"scheduler","duration":"1ms"}]}`
	state := playback.ChainRunStateEnded
	if resume {
		board = chainBoard(pkgBoards.TransitionEnd)
		state = playback.ChainRunStateSuspended
		// Conversation IDs require a 13-digit millisecond timestamp.
		time.Sleep(time.Until(time.UnixMilli(1_000_000_000_000)))
	}
	rt := newRunnerTest(t, board)
	defer rt.hub.Shutdown()
	gate := &terminalNotificationGate{TurnExecutor: rt.hub, state: state,
		reached: make(chan struct{}), release: make(chan struct{})}
	rt.runner.Hub = gate
	var release sync.Once
	unblock := func() { release.Do(func() { close(gate.release) }) }
	defer unblock()
	var harness *stubHarness
	var driver *stubDriver
	if resume {
		harness = &stubHarness{}
		rt.hub.Harnesses.Set(harnessapi.HarnessClaude, harness)
		rt.play("flow-node-1")
		driver = harness.waitForDriver(t)
		driver.session("sess-1")
		driver.text("Partial work.")
		run := rt.waitTurn()
		rt.waitSaid(run.Chat)
		// Settle the interrupted turn before the stub reports its process exit.
		if _, recorded := rt.hub.FinishTurn(rt.hub.GetJob(run.Chat), -1, true); !recorded {
			t.Fatal("the interrupted turn was not recorded")
		}
		driver.Stop()
	} else {
		rt.play("first")
	}
	select {
	case <-gate.reached:
	case <-time.After(5 * time.Second):
		t.Fatal("the previous execution did not publish its terminal state")
	}
	run := rt.last()
	rt.runner.Mu.Lock()
	previous := rt.runner.Runs[0].Done
	rt.runner.Mu.Unlock()
	if !resume {
		rt.editFlowNode("first", func(node *pkgBoards.FlowNode) { node.Duration = "1h" })
	}
	result := make(chan error, 1)
	go func() {
		var err error
		if resume {
			_, err = rt.runner.Resume(access.Identity{User: "tester"}, run.ID)
		} else {
			_, err = rt.runner.Restart(access.Identity{User: "tester"}, run.ID)
		}
		result <- err
	}()
	assertWaiting := func() {
		t.Helper()
		// The notification holds the previous loop open, so reactivation must block on Done.
		synctest.Wait()
		select {
		case err := <-result:
			t.Fatalf("reactivation returned before the previous loop exited: %v", err)
		default:
		}
	}
	assertWaiting()
	if got := rt.last().State; got != state {
		t.Fatalf("state while the previous loop is held = %s, want %s", got, state)
	}
	if invalidate {
		if resume {
			if err := rt.runner.Stop(run.ID); err != nil {
				t.Fatal(err)
			}
			if got := rt.last().State; got != playback.ChainRunStateEnded {
				t.Fatalf("state after Stop while the previous loop is held = %s, want ended", got)
			}
		} else {
			if err := rt.runner.Forget(run.ID); err != nil {
				t.Fatal(err)
			}
		}
		assertWaiting()
	}
	unblock()
	var err error
	select {
	case err = <-result:
	case <-time.After(5 * time.Second):
		t.Fatal("reactivation did not finish after the previous loop exited")
	}
	select {
	case <-previous:
	default:
		t.Fatal("reactivation returned with the previous execution still active")
	}
	if invalidate {
		if status, message := httpkit.StatusForError(err); status != http.StatusConflict || !strings.Contains(message, "chain run has changed") {
			t.Fatalf("reactivation = %v, want a changed-run conflict", err)
		}
		if resume && (rt.last().State != playback.ChainRunStateEnded || harness.last() != driver) {
			t.Fatal("the stopped run was reactivated")
		}
		return
	}
	if err != nil {
		t.Fatalf("reactivation: %v", err)
	}
	if resume {
		for _, reply := range []string{"Finished after resuming.", "Finished the successor."} {
			var next *stubDriver
			rt.waitFor("the next turn to be spawned", func() bool {
				next = harness.last()
				return next != nil && next != driver && next.spawned()
			})
			next.text(reply)
			next.finish(0)
			driver = next
		}
	} else {
		rt.waitState(playback.ChainRunStateScheduled)
		if err := rt.runner.Stop(run.ID); err != nil {
			t.Fatal(err)
		}
	}
	rt.waitIdle()
	if resume && rt.board().FlowNode("flow-node-2").Status != pkgBoards.FlowNodeStatusDone {
		t.Fatal("the resumed run did not finish its successor")
	}
}

type heldFinishBoards struct {
	pkgBoards.BoardStore
	reached chan struct{}
	release chan struct{}
	first   sync.Once
}

func (b *heldFinishBoards) Finish(handle, node, run string, result pkgBoards.PlayResult) (*pkgBoards.BoardContent, error) {
	if node == "held" {
		b.first.Do(func() {
			close(b.reached)
			<-b.release
		})
	}
	return b.BoardStore.Finish(handle, node, run, result)
}

func TestChainBoardWriteLeavesOtherRunsAndStopAvailable(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
        {"id":"held","title":"Held","type":"scheduler","duration":"1ms"},
        {"id":"free","title":"Free","type":"scheduler","duration":"1ms"}
    ]}`)
	gate := &heldFinishBoards{BoardStore: rt.boards, reached: make(chan struct{}), release: make(chan struct{})}
	rt.runner.Boards = gate
	var release sync.Once
	unblock := func() { release.Do(func() { close(gate.release) }) }
	defer unblock()
	rt.play("held")
	select {
	case <-gate.reached:
	case <-time.After(5 * time.Second):
		t.Fatal("the first run did not reach its board write")
	}
	held := rt.last()
	rt.play("free")
	rt.waitFor("the independent run to finish", func() bool { return rt.last().State == playback.ChainRunStateEnded })
	stopped := make(chan error, 1)
	go func() { stopped <- rt.runner.Stop(held.ID) }()
	select {
	case err := <-stopped:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Stop blocked on a board write")
	}
	unblock()
	rt.waitIdle()
	board := rt.board()
	for _, id := range []string{"held", "free"} {
		if node := board.FlowNode(id); node.Status != pkgBoards.FlowNodeStatusDone || node.Run != "" {
			t.Fatalf("%s after completion = %+v", id, node)
		}
	}
}
