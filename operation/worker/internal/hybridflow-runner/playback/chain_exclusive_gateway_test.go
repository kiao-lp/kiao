package playback

import (
	"encoding/json"
	"testing"

	"kiao/worker/internal/hybridflow-runner/boards"
)

func TestRouteUsesNestedGroupValuesWithoutInput(t *testing.T) {
	values := boards.NodeContext{
		Board: &boards.Board{ContextGroup: boards.ContextGroup{Values: map[string]json.RawMessage{
			"count": json.RawMessage(`7`), "tag": json.RawMessage(`"board"`),
		}}},
		Workflow: &boards.Workflow{ContextGroup: boards.ContextGroup{Values: map[string]json.RawMessage{
			"tag": json.RawMessage(`"workflow"`), "countPlus": json.RawMessage(`"{{board.count}}"`),
		}}},
	}
	node := boards.FlowNode{OnSuccess: boards.FlowNodeSuccess{FlowNodes: []string{"next"}}, Routes: []boards.Route{{
		FlowNode: "next", Condition: `context.count == 7 && workflow.countPlus == 7 && board.tag != context.tag && {{context.tag}} == "workflow"`,
	}}}
	if next, err := selectRoute(t.Context(), values, node); err != nil || next != "next" {
		t.Fatalf("selected route = %q, %v", next, err)
	}
}
