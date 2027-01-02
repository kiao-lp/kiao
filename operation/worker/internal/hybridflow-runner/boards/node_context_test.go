package boards

import (
	"encoding/json"
	"reflect"
	"testing"
)

func TestNestedGroupResolution(t *testing.T) {
	values := NodeContext{
		Board: &Board{ContextGroup: ContextGroup{ID: "b", Name: "Board", Values: map[string]json.RawMessage{
			"issue": json.RawMessage(`42`), "flag": json.RawMessage(`true`), "owner": json.RawMessage(`"{{context.name}}"`),
			"record": json.RawMessage(`{"x":1}`), "data": json.RawMessage(`["{{context.issue}}","{{input}}"]`),
		}}, BoardFolder: "/work/{{context.owner}}"},
		Workflow: &Workflow{ContextGroup: ContextGroup{ID: "w", Name: "Workflow", Values: map[string]json.RawMessage{
			"issue": json.RawMessage(`null`), "flag": json.RawMessage(`false`), "record": json.RawMessage(`{}`),
			"parent": json.RawMessage(`"{{board.data}}"`),
		}}, WorkflowFolder: "{{boardFolder}}/{{context.name}}"},
		Input: json.RawMessage(`99`),
	}
	for template, want := range map[string]string{
		"{{board.issue}} / {{context.issue}}":                   "42 / null",
		"{{context.owner}} / {{context.flag}} / {{context.id}}": "Board / false / w",
		"{{workflow.parent}}":                                   `[42,"{{input}}"]`,
		"{{workflowFolder}}/notes":                              "/work/Board/Workflow/notes",
	} {
		if got, err := values.Render(template); err != nil || got != want {
			t.Errorf("%s = %q, %v; want %q", template, got, err, want)
		}
	}
	var folders []string
	if err := values.PrepareFolders(func(folder string, _ []string, _ string) error {
		folders = append(folders, folder)
		return nil
	}); err != nil || !reflect.DeepEqual(folders, []string{"/work/Board", "/work/Board/Workflow"}) {
		t.Fatalf("prepared folders = %v, %v", folders, err)
	}
	values.Board.Values["child"] = json.RawMessage(`"{{workflow.name}}"`)
	values.Workflow.Values["loop"] = json.RawMessage(`"{{context.loop}}"`)
	for _, template := range []string{"{{context.record.x}}", "{{board.child}}", "{{context.loop}}"} {
		if _, err := values.Render(template); err == nil {
			t.Errorf("resolved %s", template)
		}
	}
	values.Workflow = nil
	if got, err := values.Render("{{context.issue}}"); err != nil || got != "42" {
		t.Fatalf("board-only context = %q, %v", got, err)
	}
}
