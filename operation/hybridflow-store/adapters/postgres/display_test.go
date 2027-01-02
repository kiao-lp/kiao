package postgres

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

func TestNoteAndValueConversionRoundTrip(t *testing.T) {
	boards, nodes, _, _ := wire(t)
	ctx := context.Background()
	board, err := boards.Create(ctx, services.NewBoardRequest{Name: "Display cards"}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	made, err := nodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{
		{Type: "value", Title: "Schema", ValueType: "json-schema"},
		{Type: "human", Title: "Next"},
	}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	schema, successor := made[0].ID, made[1].ID
	made, err = nodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{
		{Type: "human", Title: "Review", Body: "Read the proposal", Tags: []string{"review"},
			Duration: "5m", Next: successor, OutputType: schema},
	}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	id := made[0].ID
	patchAndRead := func(patch entities.FlowNodePatch) *entities.FlowNode {
		t.Helper()
		if _, err := nodes.Patch(ctx, id, patch, nil, "alex"); err != nil {
			t.Fatal(err)
		}
		stored, err := nodes.Find(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		return stored
	}
	human, note, value := entities.FlowNodeHuman, entities.FlowNodeNote, entities.FlowNodeValue
	markdown, ignored, empty := "# Proposal", "ignored", ""
	tags := []string{"replacement"}
	output := `{"approved":true}`
	patchAndRead(entities.FlowNodePatch{Output: &output})
	stored := patchAndRead(entities.FlowNodePatch{Type: &note, Note: &markdown, Tags: &tags, Body: &ignored})
	if stored.Type != note || stored.Title != "" || stored.Note != markdown || stored.Duration != "" ||
		stored.Next != "" || stored.OutputType != "" || stored.Output != "" || stored.Task != nil || !slices.Equal(stored.Tags, []string{"review"}) {
		t.Fatalf("task converted to note = %+v", stored)
	}
	stored = patchAndRead(entities.FlowNodePatch{Note: &empty})
	if stored.Note != "" {
		t.Fatalf("cleared note = %q", stored.Note)
	}
	patchAndRead(entities.FlowNodePatch{Note: &markdown})
	stored = patchAndRead(entities.FlowNodePatch{Type: &human, Note: &ignored})
	if stored.Note != "" || stored.Task == nil || stored.Task.Body != "" {
		t.Fatalf("note converted to task = %+v", stored)
	}

	jsonValue := ` [1, 2] `
	stored = patchAndRead(entities.FlowNodePatch{Type: &value, Value: &jsonValue, ValueType: &schema})
	if stored.Type != value || stored.Value != `[1, 2]` || stored.ValueType != schema || stored.Task != nil {
		t.Fatalf("task converted to typed value = %+v", stored)
	}
	stored = patchAndRead(entities.FlowNodePatch{Title: &ignored})
	if stored.Value != `[1, 2]` || stored.ValueType != schema {
		t.Fatalf("omitted value and type = %+v", stored)
	}
	if _, err := nodes.Patch(ctx, schema, entities.FlowNodePatch{Type: &human}, nil, "alex"); !errors.Is(err, entities.ErrInvalid) || !strings.Contains(err.Error(), "types other values") {
		t.Fatalf("converting a referenced schema: %v", err)
	}
	jsonNull := "null"
	stored = patchAndRead(entities.FlowNodePatch{Value: &jsonNull})
	if stored.Value != "null" || stored.ValueType != schema {
		t.Fatalf("JSON null with omitted type = %+v", stored)
	}
	stored = patchAndRead(entities.FlowNodePatch{Value: &empty, ValueType: &empty})
	if stored.Value != `{}` || stored.ValueType != "" {
		t.Fatalf("cleared value and type = %+v", stored)
	}
	patchAndRead(entities.FlowNodePatch{Value: &jsonValue, ValueType: &schema})
	stored = patchAndRead(entities.FlowNodePatch{Type: &human, Value: &ignored, ValueType: &ignored})
	if stored.Type != human || stored.Value != `{}` || stored.ValueType != "" || stored.Task == nil {
		t.Fatalf("value converted to task = %+v", stored)
	}
	if _, err := nodes.Patch(ctx, schema, entities.FlowNodePatch{Type: &note}, nil, "alex"); err != nil {
		t.Fatalf("converting a schema after its dependent was retyped: %v", err)
	}
}
