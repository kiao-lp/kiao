package runnerhttp

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
)

func TestEndOptionCleansUpTheOwnedWorkflowFolder(t *testing.T) {
	for _, test := range []struct {
		name        string
		cleanup     bool
		preexisting bool
		wantRemoved bool
	}{
		{name: "folder retained by default"},
		{name: "folder created by Start", cleanup: true, wantRemoved: true},
		{name: "pre-existing folder", cleanup: true, preexisting: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			rt := newRunnerTest(t, fmt.Sprintf(`{
				"board":{"boardFolder":"/runs","files":["/brief.md"]},
				"workflows":[{"id":"release","name":"Release","workflowFolder":"{{boardFolder}}/{{workflow.name}}","files":["/brief.md"]}],
				"flowNodes":[
					{"id":"start","type":"start","workflow":"release","onSuccess":{"flowNode":"end"}},
					{"id":"end","type":"end","workflow":"release","deleteWorkflowFolder":%t}
				]}`, test.cleanup))
			asked := rt.powersOff()
			folder := filepath.Join(rt.root, "runs", "Release")
			source := filepath.Join(rt.root, "brief.md")
			if err := os.WriteFile(source, []byte("brief"), 0o644); err != nil {
				t.Fatal(err)
			}
			if test.preexisting {
				if err := os.MkdirAll(folder, 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(filepath.Join(folder, "brief.md"), []byte("existing"), 0o644); err != nil {
					t.Fatal(err)
				}
			}

			rt.play("start")
			rt.waitIdle()
			board := rt.board()
			for _, id := range []string{"start", "end"} {
				if got := board.FlowNode(id).Status; got != pkgBoards.FlowNodeStatusDone {
					t.Errorf("%s status = %q, want done", id, got)
				}
			}
			select {
			case <-asked:
				t.Error("End powered off the runner")
			default:
			}
			if _, err := os.Stat(source); err != nil {
				t.Errorf("workflow input: %v", err)
			}
			if _, err := os.Stat(filepath.Join(rt.root, "runs", "brief.md")); err != nil && !test.preexisting {
				t.Errorf("board copy: %v", err)
			}
			if test.wantRemoved {
				if _, err := os.Stat(folder); !os.IsNotExist(err) {
					t.Errorf("folder still present: %v", err)
				}
				// Replaying End after cleanup also succeeds when the folder is gone.
				rt.play("end")
				rt.waitIdle()
				if got := rt.board().FlowNode("end").Status; got != pkgBoards.FlowNodeStatusDone {
					t.Errorf("replayed End = %q, want done", got)
				}
				return
			}
			text, err := os.ReadFile(filepath.Join(folder, "brief.md"))
			want := "brief"
			if test.preexisting {
				want = "existing"
			}
			if err != nil || string(text) != want {
				t.Errorf("retained file = %q, %v, want %q", text, err, want)
			}
		})
	}
}

func TestEndCanRunWithoutAWorkflow(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[{"id":"end","type":"end","deleteWorkflowFolder":true}]}`)
	rt.play("end")
	rt.waitIdle()
	if got := rt.board().FlowNode("end").Status; got != pkgBoards.FlowNodeStatusDone {
		t.Errorf("End status = %q, want done", got)
	}
}
