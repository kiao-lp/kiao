package runnerhttp

import (
	"errors"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/playback"
)

const usageBoard = `{"flowNodes":[
	{"id":"before","type":"scheduler","at":"2020-01-01T03:00","onSuccess":{"flowNode":"watch"}},
	{"id":"watch","type":"harness-usage","title":"Weekly limit",
	 "harnessUsage":{"harness":"codex","windowMinutes":10080,"operator":">=","percent":80},
	 "onSuccess":{"flowNode":"after"}},
	{"id":"after","type":"human","title":"Publish"}
]}`

type pollingHarness struct {
	stubHarness
	read func() (harnesses.HarnessUsageDto, error)
}

func (h *pollingHarness) Usage() (harnesses.HarnessUsageDto, error) { return h.read() }

func TestHarnessUsagePollsOnlyTheSelectedLimitAndForwardsInput(t *testing.T) {
	rt := newRunnerTest(t, usageBoard)
	if rt.runner.UsageInterval != 10*time.Minute {
		t.Fatalf("default interval = %s", rt.runner.UsageInterval)
	}
	rt.runner.UsageInterval = 5 * time.Millisecond
	ready := make(chan struct{})
	match := make(chan struct{})
	defer close(match)
	var calls atomic.Int32
	rt.hub.Harnesses.Set("codex", &pollingHarness{read: func() (harnesses.HarnessUsageDto, error) {
		w := harnesses.HarnessWindow{WindowMinutes: 10080, PercentUsed: 80}
		switch calls.Add(1) {
		case 1:
			return harnesses.HarnessUsageDto{}, errors.New("temporary failure")
		case 2:
			return harnesses.HarnessUsageDto{Windows: []harnesses.HarnessWindow{{WindowMinutes: 300, PercentUsed: 90}}}, nil
		case 3:
			w.ResetAtEpochSeconds = time.Now().Add(-time.Minute).Unix()
		case 4:
			w.PercentUsed = 79
		case 5:
			close(ready)
			<-match
		}
		return harnesses.HarnessUsageDto{Windows: []harnesses.HarnessWindow{{WindowMinutes: 300, PercentUsed: 95}, w}}, nil
	}})
	rt.editFlowNode("before", func(n *boards.FlowNode) {
		n.Status = boards.FlowNodeStatusDone
		n.Output = []byte(`{"release":42}`)
	})
	rt.play("watch")
	select {
	case <-ready:
	case <-time.After(3 * time.Second):
		t.Fatal("the event did not keep polling")
	}
	rt.waitState(playback.ChainRunStatePolling)
	board := rt.board()
	if board.FlowNode("watch").Status != boards.FlowNodeStatusRunning || board.FlowNode("after").Status != "" {
		t.Fatal("the successor started without a current matching observation")
	}
	rt.editFlowNode("before", func(n *boards.FlowNode) { n.Output = []byte(`{"release":43}`) })
	match <- struct{}{}
	rt.waitIdle()
	board = rt.board()
	event := board.FlowNode("watch")
	if event.Status != boards.FlowNodeStatusDone || string(event.Output) != `{"release":42}` ||
		board.FlowNode("after").Status != boards.FlowNodeStatusTodo || calls.Load() != 5 {
		t.Fatalf("event = %+v, successor = %+v, checks = %d", event, board.FlowNode("after"), calls.Load())
	}
}

func TestHarnessUsageImmediateInclusiveZeroAfterPredecessor(t *testing.T) {
	rt := newRunnerTest(t, strings.Replace(usageBoard, `">=","percent":80`, `"<=","percent":0`, 1))
	rt.hub.Harnesses.Set("codex", &usageHarness{dto: harnesses.HarnessUsageDto{Windows: []harnesses.HarnessWindow{
		{WindowMinutes: 10080, PercentUsed: 0},
	}}})
	rt.play("before")
	rt.waitIdle()
	if rt.board().FlowNode("after").Status != boards.FlowNodeStatusTodo {
		t.Fatal("an inclusive zero threshold did not activate the successor on entry")
	}
}

func TestHarnessUsageChecksAgainWhenAChainReturns(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"watch","type":"harness-usage","title":"Weekly limit",
		 "harnessUsage":{"harness":"codex","windowMinutes":10080,"operator":">=","percent":80},
		 "onSuccess":{"flowNode":"limit"}},
		{"id":"limit","type":"limiter","maxPasses":1,"remainingPasses":1,"revision":1,
		 "onSuccess":{"flowNodes":["watch","end"]}},
		{"id":"end","type":"end"}
	]}`)
	rt.runner.UsageInterval = 5 * time.Millisecond
	rechecked := make(chan struct{})
	match := make(chan struct{}, 1)
	defer close(match)
	var reads atomic.Int32
	rt.hub.Harnesses.Set("codex", &pollingHarness{read: func() (harnesses.HarnessUsageDto, error) {
		window := harnesses.HarnessWindow{WindowMinutes: 10080, PercentUsed: 80}
		switch reads.Add(1) {
		case 2:
			window.PercentUsed = 79
		case 3:
			close(rechecked)
			<-match
		}
		return harnesses.HarnessUsageDto{Windows: []harnesses.HarnessWindow{window}}, nil
	}})

	rt.play("watch")
	awaitLifecycleSignal(t, rechecked, "the second pass did not keep checking usage")
	polling := rt.waitState(playback.ChainRunStatePolling)
	board := rt.board()
	event := board.FlowNode("watch")
	firstCompletion := event.Completion
	if event.Run != polling.ID || event.Status != boards.FlowNodeStatusRunning || firstCompletion == 0 ||
		board.FlowNode("end").Status != "" {
		t.Fatalf("second pass should wait under a new claim: event = %+v, run = %+v", event, polling)
	}

	match <- struct{}{}
	rt.waitIdle()
	board = rt.board()
	event = board.FlowNode("watch")
	if event.Status != boards.FlowNodeStatusDone || event.Run != "" || event.Completion <= firstCompletion ||
		board.FlowNode("end").Status != boards.FlowNodeStatusDone || reads.Load() != 3 {
		t.Fatalf("second pass did not complete and reach End: event = %+v, reads = %d, run = %+v", event, reads.Load(), rt.last())
	}
	if runs := rt.runner.Snapshots(); len(runs) != 1 || runs[0].ID != polling.ID {
		t.Fatalf("the same run should complete both passes, got %+v", runs)
	}
}

func TestHarnessUsageStopReleasesClaimDuringRead(t *testing.T) {
	rt := newRunnerTest(t, usageBoard)
	started, release := make(chan struct{}), make(chan struct{})
	defer close(release)
	rt.hub.Harnesses.Set("codex", &pollingHarness{read: func() (harnesses.HarnessUsageDto, error) {
		close(started)
		<-release
		return harnesses.HarnessUsageDto{Windows: []harnesses.HarnessWindow{{WindowMinutes: 10080, PercentUsed: 99}}}, nil
	}})
	rt.play("watch")
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("no initial usage check")
	}
	rt.stop()
	rt.waitIdle()
	board := rt.board()
	if board.FlowNode("watch").Status != boards.FlowNodeStatusInterrupted || board.FlowNode("after").Status != "" {
		t.Fatal("Stop did not interrupt the event and leave its successor ready")
	}
}

func TestHarnessUsageRefusesInvalidConditionsAndUnavailableHarness(t *testing.T) {
	for _, edit := range [][2]string{
		{`"percent":80`, `"percent":101`}, {`"percent":80`, `"percent":-1`}, {`"percent":80`, `"percent":null`},
		{`"operator":">="`, `"operator":"="`}, {`"windowMinutes":10080`, `"windowMinutes":0`}, {`"harness":"codex"`, `"harness":""`},
	} {
		rt := newRunnerTest(t, strings.Replace(usageBoard, edit[0], edit[1], 1))
		if _, err := rt.runner.Play(access.Identity{}, rt.handle, "watch", ""); err == nil {
			t.Errorf("allowed %s", edit[1])
		}
	}
	rt := newRunnerTest(t, strings.Replace(usageBoard, "codex", "unknown", 1))
	rt.play("watch")
	rt.waitIdle()
	if rt.board().FlowNode("watch").Status != boards.FlowNodeStatusError || rt.board().FlowNode("after").Status != "" {
		t.Fatal("an unavailable harness must not fall back to another account")
	}
}
