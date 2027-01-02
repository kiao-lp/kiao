package runnerhttp

import (
	"encoding/json"
	"fmt"
	"os"
	"sync"
	"testing"
	"time"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/playback"
)

func TestCallTaskValuesAcrossBoards(t *testing.T) {
	data, err := os.ReadFile("../../../../../testdata/hybridflow/calls.json")
	if err != nil {
		t.Fatal(err)
	}
	var calls []json.RawMessage
	if err := json.Unmarshal(data, &calls); err != nil {
		t.Fatal(err)
	}
	for _, raw := range calls {
		var node boards.FlowNode
		if err := json.Unmarshal(raw, &node); err != nil {
			t.Fatal(err)
		}
		t.Run("value-"+node.Call.Value, func(t *testing.T) {
			const input = `{"items":[1,false,null]}`
			rt := newRunnerTest(t, `{"flowNodes":[
				{"id":"source","type":"human","output":`+input+`,"status":"done","onSuccess":{"flowNode":"caller"}},
				{"id":"caller","type":"call","onSuccess":{"flowNode":"after"}},
				{"id":"after","type":"scheduler","duration":"1ms"}]}`)
			rt.boards.boards["major"].FlowNode("caller").Call = node.Call
			rt.boards.boards["major"].FlowNode("caller").Body = node.Body
			var target boards.BoardContent
			if err := json.Unmarshal([]byte(`{"flowNodes":[
				{"id":"`+node.Call.StartID+`","type":"start","output":"stale","status":"done","onSuccess":{"flowNode":"receiver"}},
				{"id":"receiver","type":"scheduler","duration":"1ms"}]}`), &target); err != nil {
				t.Fatal(err)
			}
			rt.boards.boards["other"] = &target
			rt.play("caller")
			rt.waitIdle()
			got, err := rt.boards.Board("other")
			if err != nil {
				t.Fatal(err)
			}
			want := map[string]string{"description": `"A {{literal}} message"`, "input": input}[node.Call.Value]
			for _, id := range []string{node.Call.StartID, "receiver"} {
				if n := got.FlowNode(id); n.Status != "done" || string(n.Output) != want {
					t.Fatalf("target %s = %s, output %s, want %s", id, n.Status, n.Output, want)
				}
			}
			if after := rt.board().FlowNode("after"); after.Status != "done" || string(after.Output) != input {
				t.Fatalf("caller successor = %+v", after)
			}
		})
	}
}

func TestCallTaskWaitsForParallelBranches(t *testing.T) {
	for _, wait := range []bool{false, true} {
		t.Run(fmt.Sprintf("wait=%t", wait), func(t *testing.T) {
			rt := newRunnerTest(t, fmt.Sprintf(`{"flowNodes":[
				{"id":"caller","type":"call","call":{"startId":"start","wait":%t},"onSuccess":{"flowNode":"after"}},
				{"id":"after","type":"end"},
				{"id":"start","type":"start","onSuccess":{"flowNode":"fork"}},
				{"id":"fork","type":"gateway","onSuccess":{"flowNodes":["held","free"]}},
				{"id":"held","type":"end"},{"id":"free","type":"end"}]}`, wait))
			gate := &heldFinishBoards{BoardStore: rt.boards, reached: make(chan struct{}), release: make(chan struct{})}
			rt.runner.Boards = gate
			unblock := sync.OnceFunc(func() { close(gate.release) })
			defer unblock()
			rt.play("caller")
			select {
			case <-gate.reached:
			case <-time.After(5 * time.Second):
				t.Fatal("called branch never reached its final write")
			}
			rt.waitFor("the free branch and dispatcher", func() bool {
				return rt.board().FlowNode("free").Status == "done" && rt.runner.Snapshots()[1].State == playback.ChainRunStateEnded
			})
			if wait {
				if b := rt.board(); b.FlowNode("caller").Status != "running" || b.FlowNode("after").Completion != 0 {
					t.Fatal("the caller advanced before the last branch")
				}
			} else {
				rt.waitFor("the independent successor", func() bool { return rt.board().FlowNode("after").Status == "done" })
			}
			unblock()
			rt.waitIdle()
			if rt.board().FlowNode("after").Status != "done" {
				t.Fatal("the caller never advanced")
			}
		})
	}
}

func TestCallTaskRejectsUnavailableOrFailedChain(t *testing.T) {
	for _, target := range []string{
		`{"id":"other","type":"start"}`,
		`{"id":"start","type":"human"}`,
		`{"id":"start","type":"start","archived":true}`,
		`{"id":"start","type":"start","status":"running","run":"foreign"}`,
		`{"id":"start","type":"kiao-ready","enabled":false}`,
		`{"id":"start","type":"start","onSuccess":{"flowNode":"caller"}}`,
		`{"id":"start","type":"start","onSuccess":{"flowNode":"bad"}},{"id":"bad","type":"scheduler"}`,
		`{"id":"start","type":"start","onSuccess":{"flowNode":"bad"}},{"id":"bad","type":"shutdown"}`,
	} {
		t.Run(target, func(t *testing.T) {
			rt := newRunnerTest(t, `{"flowNodes":[
				{"id":"caller","type":"call","call":{"startId":"start","wait":true},"onSuccess":{"flowNode":"after"}},
				{"id":"after","type":"end"},`+target+`]}`)
			rt.play("caller")
			rt.waitIdle()
			b := rt.board()
			if b.FlowNode("caller").Status != "error" || b.FlowNode("after").Completion != 0 || len(rt.runner.Snapshots()) > 2 {
				t.Fatalf("nodes = %+v", b.FlowNodes)
			}
			if n := b.FlowNode("start"); n != nil && n.Status == "running" && n.Run != "foreign" {
				t.Fatal("took another worker's claim")
			}
		})
	}
}

func TestCallTaskStopWhileWaiting(t *testing.T) {
	for _, which := range []int{0, 1} {
		rt := newRunnerTest(t, `{"flowNodes":[
			{"id":"caller","type":"call","call":{"startId":"start","wait":true},"onSuccess":{"flowNode":"after"}},
			{"id":"after","type":"end"},{"id":"start","type":"start","onSuccess":{"flowNode":"delay"}},
			{"id":"delay","type":"scheduler","duration":"1h"}]}`)
		rt.play("caller")
		rt.waitFor("the scheduler", func() bool { return rt.board().FlowNode("delay").Status == "running" })
		runs := rt.runner.Snapshots()
		if err := rt.runner.Stop(runs[which].ID); err != nil {
			t.Fatal(err)
		}
		if which == 0 {
			rt.waitFor("the caller to stop", func() bool { return rt.runner.Snapshots()[0].State == playback.ChainRunStateEnded })
			if rt.board().FlowNode("delay").Status != "running" {
				t.Fatal("stopped the independent chain")
			}
			rt.stop()
		}
		rt.waitIdle()
		b := rt.board()
		if b.FlowNode("caller").Run != "" || b.FlowNode("after").Completion != 0 || (which == 1 && b.FlowNode("caller").Status != "error") {
			t.Fatalf("stopped calls = %+v", b.FlowNodes)
		}
	}
}

func TestCallTaskRequiresSuccessfulStartEvenWithoutWaiting(t *testing.T) {
	rt := newRunnerTest(t, `{"workflows":[{"id":"release","name":"Release","workflowFolder":"/runs/{{workflow.issueId}}"}],
		"flowNodes":[
			{"id":"caller","type":"call","call":{"startId":"start"},"onSuccess":{"flowNode":"after"}},
			{"id":"after","type":"end"},
			{"id":"start","type":"start","workflow":"release"}
		]}`)
	rt.play("caller")
	rt.waitIdle()
	b := rt.board()
	if b.FlowNode("start").Status != "error" || b.FlowNode("caller").Status != "error" || b.FlowNode("after").Completion != 0 {
		t.Fatalf("failed start = %+v", b.FlowNodes)
	}
}

func TestCallTaskCannotRecoverAnotherWorkersClaim(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"caller","type":"call","call":{"startId":"start"},"status":"running","run":"foreign"},
		{"id":"start","type":"start"}]}`)
	rt.play("caller")
	rt.waitIdle()
	if b := rt.board(); b.FlowNode("caller").Run != "foreign" || b.FlowNode("start").Completion != 0 {
		t.Fatalf("took another worker's claim = %+v", b.FlowNodes)
	}
}

func TestCallTaskWaitsAcrossSuspension(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"caller","type":"call","call":{"startId":"start","wait":true},"onSuccess":{"flowNode":"after"}},
		{"id":"after","type":"end"},
		{"id":"start","type":"start","onSuccess":{"flowNode":"work"}},
		{"id":"work","type":"ai","body":"Review.",
		 "settings":{"agent":"claude","model":"opus","effort":"high","permission":"bypassPermissions","folder":"/"}}
	]}`)
	rt.answers(`{"type":"system","subtype":"init","session_id":"sess-1"}` + "\n" +
		`{"type":"assistant","message":{"content":[{"type":"text","text":"Partial answer."}]}}` + "\n")
	rt.play("caller")
	rt.waitFor("the called turn", func() bool {
		run := rt.last()
		return run.FlowNodeID == "work" && run.Chat != "" && rt.hub.IsRunning(run.Chat)
	})
	child := rt.last()
	rt.waitSaid(child.Chat)
	rt.hub.StopProcess(child.Chat, "tester")
	rt.waitFor("the called run to suspend", func() bool { return rt.last().State == playback.ChainRunStateSuspended })
	if b := rt.board(); b.FlowNode("caller").Status != "running" || b.FlowNode("after").Completion != 0 {
		t.Fatal("suspension released the caller")
	}
	rt.answers("Finished.")
	if _, err := rt.runner.Resume(access.Identity{User: "tester"}, child.ID); err != nil {
		t.Fatal(err)
	}
	rt.waitIdle()
	if b := rt.board(); b.FlowNode("caller").Status != "done" || b.FlowNode("after").Status != "done" {
		t.Fatalf("the caller did not follow the resumed run: %+v", b.FlowNodes)
	}
}
