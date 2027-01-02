package services_test

import (
	"encoding/json"
	"errors"
	"os"
	"testing"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

func TestFlowNodeDataTypes(t *testing.T) {
	data, err := os.ReadFile("../../../../testdata/hybridflow/data-types.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Type                  string
		Input, Output, Shared bool
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, tc := range cases {
		t.Run(tc.Type, func(t *testing.T) {
			_, nodes, board := board(t)
			ctx := t.Context()
			made, err := nodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{
				{Type: tc.Type, InputType: "  " + schemaID},
				{ID: schemaID, Type: "value", ValueType: "json-schema"},
				{ID: typedID, Type: "value", ValueType: "json-schema"},
			}, "owner")
			if err != nil {
				t.Fatal(err)
			}
			node := made[0]
			if (node.InputType == schemaID) != tc.Input || (node.OutputType == schemaID) != tc.Shared {
				t.Fatalf("create with input = %q → %q", node.InputType, node.OutputType)
			}
			patch := func(edit entities.FlowNodePatch, input, output string) {
				t.Helper()
				saved, err := nodes.Patch(ctx, node.ID, edit, nil, "owner")
				if err != nil || saved.InputType != input || saved.OutputType != output {
					t.Fatalf("patch = %+v, %v, want %q → %q", saved, err, input, output)
				}
			}
			var input, output string
			if tc.Input {
				input = schemaID
			}
			if tc.Output {
				output = typedID
			}
			if tc.Shared {
				input = typedID
			}
			patch(entities.FlowNodePatch{OutputType: new(typedID)}, input, output)
			if tc.Shared {
				patch(entities.FlowNodePatch{InputType: new("")}, "", "")
				patch(entities.FlowNodePatch{InputType: new(schemaID)}, schemaID, schemaID)
				patch(entities.FlowNodePatch{OutputType: new("")}, "", "")
				_, err := nodes.Patch(ctx, node.ID, entities.FlowNodePatch{InputType: new(schemaID), OutputType: new(typedID)}, nil, "owner")
				if !errors.Is(err, entities.ErrInvalid) {
					t.Fatalf("conflicting types = %v", err)
				}
			}
		})
	}
}

func TestRejectInvalidBatchDataTypes(t *testing.T) {
	for _, request := range []services.NewFlowNodeRequest{
		{Type: "gateway", InputType: schemaID, OutputType: typedID},
		{Type: "end", InputType: plainID},
	} {
		_, nodes, board := board(t)
		_, err := nodes.Create(t.Context(), board.ID, []services.NewFlowNodeRequest{
			request,
			{ID: schemaID, Type: "value", ValueType: "json-schema"},
			{ID: typedID, Type: "value", ValueType: "json-schema"},
			{ID: plainID, Type: "value"},
		}, "owner")
		if !errors.Is(err, entities.ErrInvalid) {
			t.Fatalf("create %s with invalid types = %v", request.Type, err)
		}
	}
}

func TestInputSchemaReferencesAndConversion(t *testing.T) {
	_, nodes, board := board(t)
	ctx := t.Context()
	made, err := nodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{
		{Type: "system-script", InputType: schemaID, OutputType: typedID},
		{ID: schemaID, Type: "value", ValueType: "json-schema"},
		{ID: typedID, Type: "value", ValueType: "json-schema"},
		{ID: plainID, Type: "value"},
	}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	id := made[0].ID
	if _, err := nodes.Patch(ctx, schemaID, entities.FlowNodePatch{ValueType: new("")}, nil, "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("retyped an input schema in use: %v", err)
	}
	for _, bad := range []string{plainID, "json-schema"} {
		if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{InputType: &bad}, nil, "owner"); !errors.Is(err, entities.ErrInvalid) {
			t.Fatalf("input type %q = %v", bad, err)
		}
	}
	passive, err := nodes.Patch(ctx, id, entities.FlowNodePatch{Type: new(entities.FlowNodeScheduler)}, nil, "owner")
	if err != nil || passive.InputType != "" || passive.OutputType != "" {
		t.Fatalf("ambiguous conversion = %+v, %v", passive, err)
	}
	end, err := nodes.Patch(ctx, id, entities.FlowNodePatch{Type: new(entities.FlowNodeEnd), InputType: new(schemaID)}, nil, "owner")
	if err != nil || end.InputType != schemaID || end.OutputType != "" {
		t.Fatalf("end = %+v, %v", end, err)
	}
	if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{Archived: new(true)}, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.Patch(ctx, schemaID, entities.FlowNodePatch{ValueType: new("")}, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{Archived: new(false)}, nil, "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("restored with invalid input schema: %v", err)
	}
}
