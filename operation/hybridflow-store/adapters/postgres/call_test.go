package postgres

import (
	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
	"testing"
)

func TestCallTaskPersistence(t *testing.T) {
	boards, nodes, store, _ := wire(t)
	ctx := t.Context()
	b, err := boards.Create(ctx, services.NewBoardRequest{Name: "Calls"}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	ids := uuidIDs{store: store}
	options := entities.CallOptions{StartID: ids.NewID(), Value: "description", Wait: true}
	made, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
		{Type: "call", Body: "message", Call: &options}, {ID: options.StartID, Type: "start"},
	}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	id := made[0].ID
	node, err := nodes.StartPlay(ctx, id, "run", "owner")
	if err != nil || node.Call == nil || *node.Call != options || node.Task.Body != "message" {
		t.Fatalf("claim = %+v %v", node, err)
	}
	if _, err = nodes.EndPlay(ctx, id, "run", "owner", entities.PlayResult{Status: entities.StatusDone}); err != nil {
		t.Fatal(err)
	}
	options.Wait = false
	options.Value = "input"
	node, err = nodes.Patch(ctx, id, entities.FlowNodePatch{Call: &options}, nil, "owner")
	if err != nil || node.Call == nil || *node.Call != options {
		t.Fatalf("patch = %+v %v", node, err)
	}
	node, err = nodes.Patch(ctx, id, entities.FlowNodePatch{Type: new(entities.FlowNodeHuman)}, nil, "owner")
	if err != nil || node.Call != nil || node.Task.Body != "message" {
		t.Fatalf("convert = %+v %v", node, err)
	}
}
