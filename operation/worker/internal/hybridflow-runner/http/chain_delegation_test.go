package runnerhttp

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/playback"
	"kiao/worker/internal/hybridflow-runner/playback/state"
)

// One target. Losing the first reply simulates
// a broken connection after the target accepted the work.
type testRelay struct {
	exchange                  sync.Mutex
	messages                  chan state.RunnerMessage
	replies                   chan state.RunnerReply
	starts                    atomic.Int32
	inspections               atomic.Int32
	stops                     atomic.Int32
	unknownBeforeRegistration int
	loseAck                   bool
	refuse                    string
	incompatible              bool
}

func (s *testRelay) Exchange(ctx context.Context, target string, req state.RunnerRequest) (state.RunnerReply, error) {
	s.exchange.Lock()
	defer s.exchange.Unlock()
	if target != "B" {
		return state.RunnerReply{Error: "unknown target"}, nil
	}
	if req.Action == "start" {
		s.starts.Add(1)
	}
	// A previous worker version registers the run after preparing the agent.
	if req.Action == "inspect" && s.unknownBeforeRegistration > 0 {
		s.unknownBeforeRegistration--
		return state.RunnerReply{Error: "The target cannot confirm this delegated run. Check the target worker before restarting."}, nil
	}
	if s.refuse != "" {
		return state.RunnerReply{Error: s.refuse}, nil
	}
	if s.incompatible {
		return state.RunnerReply{Run: &state.HarnessChainRunDto{ID: req.ID, RunnerID: "C"}}, nil
	}
	select {
	case s.messages <- state.RunnerMessage{Ticket: "test", Body: req}:
	case <-ctx.Done():
		return state.RunnerReply{}, ctx.Err()
	}
	select {
	case reply := <-s.replies:
		if req.Action == "inspect" && reply.Run != nil {
			s.inspections.Add(1)
		}
		if req.Action == "stop" && reply.Run != nil {
			s.stops.Add(1)
		}
		if req.Action == "start" && s.loseAck {
			return state.RunnerReply{}, errors.New("lost acknowledgement")
		}
		return reply, nil
	case <-ctx.Done():
		return state.RunnerReply{}, ctx.Err()
	}
}
func (s *testRelay) Receive(ctx context.Context, _ string) (state.RunnerMessage, error) {
	select {
	case message := <-s.messages:
		return message, nil
	case <-ctx.Done():
		return state.RunnerMessage{}, ctx.Err()
	}
}
func (s *testRelay) Reply(ctx context.Context, _, _ string, reply state.RunnerReply) error {
	select {
	case s.replies <- reply:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func pairedRunners(t *testing.T, board string) (*runnerTest, *runnerTest, *testRelay) {
	t.Helper()
	a, b := newRunnerTest(t, board), newRunnerTest(t, "{}")
	b.boards, b.runner.Boards = a.boards, a.boards
	relay := &testRelay{messages: make(chan state.RunnerMessage), replies: make(chan state.RunnerReply)}
	runners := stubRunners{byID: map[string]*boards.ManagedRunner{"A": {Name: "Desktop"}, "B": {Name: "Server"}}}
	for id, rt := range map[string]*runnerTest{"A": a, "B": b} {
		rt.cfg.AdoptRunnerID(id)
		rt.runner.Runners, rt.runner.Relay = runners, relay
		t.Cleanup(rt.runner.Terminals.Close)
		t.Cleanup(rt.hub.Shutdown)
	}
	go b.runner.ReceiveDelegations(t.Context())
	return a, b, relay
}

func TestDelegationKeepsTheActiveRunnerAndCapturedInput(t *testing.T) {
	for _, entry := range []string{"start", "local", "remote"} {
		t.Run(entry, func(t *testing.T) {
			a, b, relay := pairedRunners(t, `{"flowNodes":[
                {"id":"start","type":"start","settings":{"runner":"B"},"onSuccess":{"flowNode":"local"}},
                {"id":"local","type":"system-script","script":"pwd","timeoutSeconds":5,"onSuccess":{"flowNodes":["remote"]}},
                {"id":"remote","type":"system-script","script":"pwd","timeoutSeconds":5,"settings":{"runner":"B"},"onSuccess":{"flowNodes":["python"]}},
                {"id":"python","type":"system-script","scriptType":"python","script":"import os\nprint(os.getcwd())","timeoutSeconds":5,"onSuccess":{"flowNodes":["return"]}},
                {"id":"return","type":"system-script","script":"pwd; echo \"$CODE\"","timeoutSeconds":5,"settings":{"runner":"A"},"environment":{"CODE":"{{input.exitCode}}"}}
            ]}`)
			relay.loseAck = true
			a.play(entry)
			a.waitIdle()
			logs := scriptRunLogs(t, a)
			want := "BBA"
			if entry == "start" {
				want = "BBBA"
			} else if entry == "local" {
				want = "ABBA"
			}
			if len(logs) != len(want) || relay.starts.Load() != 1 || len(b.runner.Snapshots()) != 1 {
				t.Fatalf("run = %+v, logs = %+v, starts = %d", a.last(), logs, relay.starts.Load())
			}
			for i, log := range logs {
				dir := map[byte]string{'A': a.root, 'B': b.root}[want[i]]
				if log.RunnerID != string(want[i]) || !strings.HasPrefix(log.Stdout, dir+"\n") || (want[i] == 'B' && log.TerminalID != "") {
					t.Errorf("log %d: %+v", i, log)
				}
			}
			if got := logs[len(logs)-1].Stdout; got != a.root+"\n0\n" || a.last().RunnerID != "A" || a.last().RemoteRunID != "" {
				t.Fatalf("result %q on %+v", got, a.last())
			}
		})
	}
}

func TestDelegationStopFromOrigin(t *testing.T) {
	a, b, _ := pairedRunners(t, `{"flowNodes":[
        {"id":"timer","type":"scheduler","settings":{"runner":"B"},"duration":"1m","onSuccess":{"flowNode":"never"}},
        {"id":"never","type":"system-script","script":"exit 1","timeoutSeconds":1}
    ]}`)
	a.play("timer")
	run := a.waitState(playback.ChainRunStateScheduled)
	if run.RunnerID != "B" || run.RemoteRunID != b.last().ID {
		t.Fatalf("wrong target: %+v", run)
	}
	if err := a.runner.Stop(run.ID); err != nil {
		t.Fatal(err)
	}
	a.waitIdle()
	b.waitIdle()
	if a.board().FlowNode("never").Run != "" || len(scriptRunLogs(t, a)) != 0 || a.last().Ending != "Stopped." {
		t.Fatalf("unexpected continuation: %+v", a.last())
	}
}

func TestDelegationChecksPermissionOnTarget(t *testing.T) {
	a, b, relay := pairedRunners(t, `{"flowNodes":[{"id":"task","type":"ai","title":"Run",
        "settings":{"runner":"B","agent":"claude","model":"opus","effort":"high","permission":"bypassPermissions","folder":"/"}}]}`)
	a.cfg.BypassEnabled, b.cfg.BypassEnabled = true, false
	// The refusal must remain available to Inspect even if the first reply is lost.
	relay.loseAck = true
	a.play("task")
	a.waitIdle()
	node := b.board().FlowNode("task")
	if !strings.Contains(a.last().Ending, "Bypass permissions") || !strings.Contains(b.last().Ending, "Bypass permissions") ||
		node.Chat != "" || node.Run != "" || node.Status == boards.FlowNodeStatusDone || relay.starts.Load() != 1 {
		t.Fatalf("target policy: %+v, task %+v", a.last(), node)
	}
}

func TestDelegationNeverFallsBack(t *testing.T) {
	for _, problem := range []string{"offline", "access denied", "incompatible"} {
		t.Run(problem, func(t *testing.T) {
			a, b, relay := pairedRunners(t, `{"flowNodes":[{"id":"remote","type":"system-script","settings":{"runner":"B"},"script":"pwd","timeoutSeconds":1}]}`)
			if problem == "incompatible" {
				relay.incompatible = true
			} else {
				relay.refuse = problem
			}
			a.play("remote")
			a.waitIdle()
			if !strings.Contains(a.last().Ending, problem) || relay.starts.Load() != 1 || len(scriptRunLogs(t, a)) != 0 || len(b.runner.Snapshots()) != 0 {
				t.Fatalf("unexpected execution or ending: %+v", a.last())
			}
		})
	}
}

func TestDelegatedForksCanBeFollowedAndStoppedIndependently(t *testing.T) {
	a, b, relay := pairedRunners(t, `{"flowNodes":[
        {"id":"entry","type":"start","settings":{"runner":"B"},"onSuccess":{"flowNode":"fork"}},
        {"id":"fork","type":"gateway","onSuccess":{"flowNodes":["wait","return"]}},
        {"id":"wait","type":"scheduler","duration":"1m"},
        {"id":"return","type":"system-script","settings":{"runner":"A"},"script":"pwd","timeoutSeconds":5}
    ]}`)
	a.play("entry")
	var wait, back *state.HarnessChainRunDto
	a.waitFor("each branch to appear at the origin", func() bool {
		for _, run := range a.runner.Snapshots() {
			switch run.RootFlowNodeID {
			case "wait":
				wait = run
			case "return":
				back = run
			}
		}
		return wait != nil && wait.State == playback.ChainRunStateScheduled && back != nil && back.State == playback.ChainRunStateEnded
	})
	if err := a.runner.Stop(wait.ID); err != nil {
		t.Fatal(err)
	}
	a.waitIdle()
	b.waitIdle()
	logs, err := a.runner.SystemScriptLogs(back.ID)
	if err != nil || wait.RunnerID != "B" || back.RunnerID != "A" || relay.starts.Load() != 1 || len(logs) != 1 || logs[0].Stdout != a.root+"\n" {
		t.Fatalf("branches %+v, %+v, logs %+v: %v", wait, back, logs, err)
	}
}

func TestDelegationUsesTargetHarnessAndConversation(t *testing.T) {
	a, b, _ := pairedRunners(t, `{"flowNodes":[
        {"id":"task","type":"ai","title":"Review",
         "settings":{"runner":"B","agent":"claude","model":"opus","effort":"high","permission":"bypassPermissions","folder":"/"}}
    ]}`)
	a.cfg.BypassEnabled, b.cfg.BypassEnabled = false, true
	a.play("task")
	a.waitIdle()
	node := a.board().FlowNode("task")
	if node.Status != boards.FlowNodeStatusDone || node.Chat == "" || a.last().RunnerID != "B" || a.last().Chat != node.Chat {
		t.Fatalf("task %+v, run %+v", node, a.last())
	}
	if _, err := b.convs.Get(node.Chat); err != nil {
		t.Fatal(err)
	}
	if _, err := a.convs.Get(node.Chat); err == nil {
		t.Fatal("foreign chat copied to the launching worker")
	}
}

// Hold the first agent lookup before the target can claim the card. A second
// lookup uses the ordinary test harness after preparation completes.
type delayedAgent struct {
	entered chan struct{}
	release chan struct{}
	once    sync.Once
}

func (a *delayedAgent) Agent(string) (*boards.ManagedAgent, error) {
	a.once.Do(func() {
		close(a.entered)
		<-a.release
	})
	return nil, boards.ErrAgentUnknown
}

func TestDelegationDuringAgentPreparation(t *testing.T) {
	for _, action := range []string{"finish", "stop", "lose-ack"} {
		t.Run(action, func(t *testing.T) {
			a, b, relay := pairedRunners(t, `{"flowNodes":[
                {"id":"task","type":"ai","title":"Review",
                 "settings":{"runner":"B","agent":"claude","model":"opus","effort":"high","permission":"bypassPermissions","folder":"/"}}
            ]}`)
			gate := &delayedAgent{entered: make(chan struct{}), release: make(chan struct{})}
			release := sync.OnceFunc(func() { close(gate.release) })
			defer release()
			b.runner.Agents = gate
			relay.loseAck = action == "lose-ack"
			a.play("task")
			select {
			case <-gate.entered:
			case <-time.After(3 * time.Second):
				t.Fatal("agent preparation did not start")
			}
			a.waitFor("Inspect to return during agent preparation", func() bool { return relay.inspections.Load() > 0 })
			run := a.live()
			if run == nil || run.RemoteRunID != b.last().ID || run.RunnerID != "B" ||
				len(run.FlowNodes) == 0 || b.board().FlowNode("task").Run != "" {
				t.Fatalf("incorrect state before claim: %+v", run)
			}
			if action == "stop" {
				if err := a.runner.Stop(run.ID); err != nil {
					t.Fatal(err)
				}
				a.waitFor("target to acknowledge Stop", func() bool { return relay.stops.Load() > 0 })
			}
			release()
			a.waitIdle()
			b.waitIdle()
			node := a.board().FlowNode("task")
			if relay.starts.Load() != 1 || len(b.runner.Snapshots()) != 1 {
				t.Fatalf("launches %d, target runs %d", relay.starts.Load(), len(b.runner.Snapshots()))
			}
			if action == "stop" {
				if node.Run != "" || node.Chat != "" || node.Status == boards.FlowNodeStatusDone || a.last().Ending != "Stopped." ||
					len(a.prompts()) != 0 || len(b.prompts()) != 0 {
					t.Fatalf("task ran after Stop: %+v, %+v", node, a.last())
				}
			} else if node.Status != boards.FlowNodeStatusDone || a.last().Chat != node.Chat || node.Chat == "" ||
				len(a.prompts()) != 0 || len(b.prompts()) != 1 {
				t.Fatalf("task %+v, run %+v", node, a.last())
			}
			checkNoDelegationAlert(t, a)
		})
	}
}

func checkNoDelegationAlert(t *testing.T, a *runnerTest) {
	t.Helper()
	log, err := os.ReadFile(filepath.Join(a.cfg.StatePath, playback.ChainRunsDirName, a.last().ID, playback.ChainRunLogFileName))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(log), `"level":"warning"`) || strings.Contains(string(log), `"level":"error"`) {
		t.Fatalf("unexpected alert on a confirmed launch: %s", log)
	}
}

func TestDelegationWaitsForOlderTargetRegistrationAfterTimeout(t *testing.T) {
	a, b, relay := pairedRunners(t, `{"flowNodes":[{"id":"entry","type":"start","settings":{"runner":"B"}}]}`)
	relay.loseAck = true
	relay.unknownBeforeRegistration = 2
	a.play("entry")
	a.waitIdle()
	b.waitIdle()
	if relay.starts.Load() != 1 || relay.inspections.Load() == 0 || a.last().Ending != b.last().Ending ||
		b.board().FlowNode("entry").Status != boards.FlowNodeStatusDone {
		t.Fatalf("target run %+v, origin %+v, launches %d", b.last(), a.last(), relay.starts.Load())
	}
	checkNoDelegationAlert(t, a)
}

func TestDelegationEndsIfTheTargetNeverConfirms(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		// Run IDs include a 13-digit Unix timestamp.
		time.Sleep(2 * 365 * 24 * time.Hour)
		a, b, relay := pairedRunners(t, `{"flowNodes":[{"id":"entry","type":"start","settings":{"runner":"B"}}]}`)
		relay.loseAck = true
		relay.unknownBeforeRegistration = 100
		a.play("entry")
		synctest.Wait()
		time.Sleep(19 * time.Second)
		synctest.Wait()
		if a.live() == nil {
			t.Fatal("gave up during the confirmation window")
		}
		time.Sleep(2 * time.Second)
		synctest.Wait()
		run := a.last()
		if run.State != playback.ChainRunStateEnded || !strings.Contains(run.Ending, "cannot confirm") ||
			!strings.Contains(run.Ending, b.last().ID) || relay.starts.Load() != 1 {
			t.Fatalf("origin %+v, launches %d", run, relay.starts.Load())
		}
	})
}
