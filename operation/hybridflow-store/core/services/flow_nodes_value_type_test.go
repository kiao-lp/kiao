package services_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

const (
	schemaID = "11111111-1111-1111-1111-111111111111"
	typedID  = "22222222-2222-2222-2222-222222222222"
	plainID  = "33333333-3333-3333-3333-333333333333"
)

func TestValueTypeLifecycle(t *testing.T) {
	_, flowNodes, b := board(t)
	ctx := context.Background()
	ui := `{"name":{"ui:title":"Full name"}}`
	made, err := flowNodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
		{ID: schemaID, Title: "Person", Type: "value", Value: `{"type":"object"}`, ValueType: "json-schema", UISchema: ui},
		{ID: typedID, Title: "Ada", Type: "value", Value: `{"name":"Ada"}`, ValueType: schemaID},
	}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	if made[0].ValueType != "json-schema" || made[1].ValueType != schemaID {
		t.Errorf("valueTypes = %q, %q", made[0].ValueType, made[1].ValueType)
	}
	if _, err := flowNodes.Patch(ctx, typedID, entities.FlowNodePatch{UISchema: &ui}, nil, "alex"); !errors.Is(err, entities.ErrInvalid) {
		t.Errorf("presentation on the typed value err = %v, want ErrInvalid", err)
	}
	if _, err := flowNodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
		{ID: plainID, Title: "Bad", Type: "value", Value: `{}`, ValueType: typedID},
	}, "alex"); !errors.Is(err, entities.ErrInvalid) {
		t.Errorf("typed by non-schema err = %v, want ErrInvalid", err)
	}
	if _, err := flowNodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
		{Title: "Bad", Type: "value", Value: `{}`, ValueType: "yaml"},
	}, "alex"); !errors.Is(err, entities.ErrInvalid) {
		t.Errorf("unknown static type err = %v, want ErrInvalid", err)
	}
	empty := ""
	if _, err := flowNodes.Patch(ctx, schemaID, entities.FlowNodePatch{ValueType: &empty}, nil, "alex"); !errors.Is(err, entities.ErrInvalid) {
		t.Errorf("untyping a schema in use err = %v, want ErrInvalid", err)
	}
	patched, err := flowNodes.Patch(ctx, typedID, entities.FlowNodePatch{ValueType: &empty}, nil, "alex")
	if err != nil {
		t.Fatal(err)
	}
	if patched.ValueType != "" {
		t.Errorf("cleared valueType = %q", patched.ValueType)
	}
	patched, err = flowNodes.Patch(ctx, schemaID, entities.FlowNodePatch{ValueType: &empty}, nil, "alex")
	if err != nil {
		t.Fatal(err)
	}
	if patched.UISchema != "" || patched.Value != made[0].Value {
		t.Errorf("untyped schema has value %s and presentation %q", patched.Value, patched.UISchema)
	}
}

func TestValueCannotTypeItself(t *testing.T) {
	_, flowNodes, b := board(t)
	_, err := flowNodes.Create(context.Background(), b.ID, []services.NewFlowNodeRequest{
		{ID: schemaID, Title: "Self", Type: "value", Value: `{}`, ValueType: schemaID},
	}, "alex")
	if !errors.Is(err, entities.ErrInvalid) {
		t.Errorf("self type err = %v, want ErrInvalid", err)
	}
}

func TestPatchValueTypeReferences(t *testing.T) {
	boards, nodes, b := board(t)
	ctx := context.Background()
	if _, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
		{ID: schemaID, Type: "value", Title: "Schema", ValueType: "json-schema"},
		{ID: typedID, Type: "value", ValueType: schemaID},
		{ID: plainID, Type: "value"},
	}, "alex"); err != nil {
		t.Fatal(err)
	}
	other, err := boards.Create(ctx, services.NewBoardRequest{Name: "Other"}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	const foreignID = "44444444-4444-4444-4444-444444444444"
	if _, err := nodes.Create(ctx, other.ID, []services.NewFlowNodeRequest{
		{ID: foreignID, Type: "value", ValueType: "json-schema"},
		{Type: "human", OutputType: schemaID},
	}, "alex"); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name string
		id   string
		ref  string
		want string
	}{
		{"self reference", typedID, typedID, "a value cannot type itself"},
		{"reference to a plain value", typedID, plainID, "is not a value typed as JSON Schema"},
		{"foreign schema before dependent checks", schemaID, foreignID, "is on another board"},
		{"task output dependency before value dependency", schemaID, "", `value "Schema" types flow node inputs or outputs`},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, err := nodes.Patch(ctx, test.id, entities.FlowNodePatch{ValueType: &test.ref}, nil, "alex")
			if !errors.Is(err, entities.ErrInvalid) || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("patch error = %v, want %q", err, test.want)
			}
		})
	}
}

func TestArchivedSchemaReferencesAreInactive(t *testing.T) {
	_, nodes, b := board(t)
	ctx := t.Context()
	_, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
		{ID: schemaID, Type: "value", ValueType: "json-schema"},
		{ID: typedID, Type: "value", ValueType: schemaID},
		{ID: plainID, Type: "hybrid", OutputType: schemaID},
	}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	archive := entities.FlowNodePatch{Archived: new(true)}
	if _, err := nodes.Patch(ctx, schemaID, archive, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.SchemaValue(ctx, schemaID); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("archived schema available: %v", err)
	}
	if _, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{{Type: "human", OutputType: schemaID}}, "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("selected archived schema: %v", err)
	}
	for _, id := range []string{typedID, plainID} {
		if _, err := nodes.Patch(ctx, id, archive, nil, "owner"); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := nodes.Patch(ctx, schemaID, entities.FlowNodePatch{Archived: new(false), ValueType: new("")}, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{typedID, plainID} {
		if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{Archived: new(false)}, nil, "owner"); !errors.Is(err, entities.ErrInvalid) {
			t.Fatalf("restored %s with invalid schema: %v", id, err)
		}
	}
}
