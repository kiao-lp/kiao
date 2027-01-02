package services_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

func TestCreateNoteKeepsOnlyMarkdown(t *testing.T) {
	_, flowNodes, b := board(t)
	made, err := flowNodes.Create(context.Background(), b.ID, []services.NewFlowNodeRequest{
		{Title: "Ignored", Type: "note", Tags: []string{"x"}, Note: "# Hello\n\n[link](/a.md)", Body: "ignored"},
	}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	if made[0].Type != entities.FlowNodeNote || made[0].Title != "" || len(made[0].Tags) != 0 {
		t.Errorf("note = %+v, want no title or tags", made[0])
	}
	if made[0].Note != "# Hello\n\n[link](/a.md)" || made[0].Task != nil {
		t.Errorf("note content = %q task=%v", made[0].Note, made[0].Task)
	}
	if err := made[0].Runnable(); !errors.Is(err, entities.ErrFlowNodeNotRunnable) {
		t.Errorf("note runnable = %v", err)
	}
}

func TestCreateValueValidatesJSON(t *testing.T) {
	_, flowNodes, b := board(t)
	made, err := flowNodes.Create(context.Background(), b.ID, []services.NewFlowNodeRequest{
		{Title: "Config", Type: "value", Value: `{ "a": 1 }`},
	}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	if made[0].Value != `{"a":1}` {
		t.Errorf("value = %q, want compact JSON", made[0].Value)
	}
	if _, err := flowNodes.Create(context.Background(), b.ID, []services.NewFlowNodeRequest{
		{Title: "Bad", Type: "value", Value: `{nope`},
	}, "alex"); !errors.Is(err, entities.ErrInvalid) {
		t.Errorf("bad JSON err = %v, want ErrInvalid", err)
	}
}

func TestPatchNoteAndValue(t *testing.T) {
	_, flowNodes, b := board(t)
	ctx := context.Background()
	made, err := flowNodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
		{Type: "note", Note: "old"},
		{Title: "Cfg", Type: "value", Value: `{"a":1}`},
	}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	note := "new **text**"
	patched, err := flowNodes.Patch(ctx, made[0].ID, entities.FlowNodePatch{Note: &note}, nil, "alex")
	if err != nil {
		t.Fatal(err)
	}
	if patched.Note != note {
		t.Errorf("patched note = %q", patched.Note)
	}
	bad := "{bad"
	if _, err := flowNodes.Patch(ctx, made[1].ID, entities.FlowNodePatch{Value: &bad}, nil, "alex"); !errors.Is(err, entities.ErrInvalid) {
		t.Errorf("bad value patch err = %v", err)
	}
	good := "[1, 2]"
	patched, err = flowNodes.Patch(ctx, made[1].ID, entities.FlowNodePatch{Value: &good}, nil, "alex")
	if err != nil {
		t.Fatal(err)
	}
	if patched.Value != "[1,2]" {
		t.Errorf("patched value = %q", patched.Value)
	}
}

func TestDisplayPatchErrorPriority(t *testing.T) {
	_, flowNodes, board := board(t)
	ctx := context.Background()
	made, err := flowNodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{
		{Type: "human", Title: "Review"},
		{Type: "value", ID: schemaID, Title: "Schema", ValueType: "json-schema"},
		{Type: "value", ValueType: schemaID},
	}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	human, note, role := entities.FlowNodeHuman, entities.FlowNodeNote, entities.FlowNodeRole
	routes := []entities.Route{{FlowNode: made[0].ID}}
	badKind, badPeople := entities.RoleKind("other"), []string{"Ada\nGrace"}
	badRole, badJSON, badValueType := strptr("bad role"), strptr("{"), strptr("yaml")
	for _, test := range []struct {
		name  string
		node  entities.FlowNode
		patch entities.FlowNodePatch
		want  string
	}{
		{"schedule before routes", made[0], entities.FlowNodePatch{Type: &role, Duration: strptr("later"), Routes: &routes, RoleID: badRole},
			"duration must be positive"},
		{"routes before value syntax", made[1], entities.FlowNodePatch{Type: &note, Routes: &routes, Value: badJSON},
			"only exclusive gateways and scripts can have routes"},
		{"note validates JSON before value type", made[1], entities.FlowNodePatch{Type: &note, Value: badJSON, ValueType: badValueType},
			"value must be valid JSON"},
		{"note validates value type before dependencies", made[1], entities.FlowNodePatch{Type: &note, Value: strptr("{}"), ValueType: badValueType},
			`value type "yaml"`},
		{"role ignores value syntax before checking dependencies", made[1], entities.FlowNodePatch{Type: &role, Value: badJSON, ValueType: badValueType, RoleID: badRole},
			`value "Schema" types other values`},
		{"schema removal before output type", made[1], entities.FlowNodePatch{Type: &human, OutputType: strptr("unknown")},
			`value "Schema" types other values`},
		{"role ID before kind", made[0], entities.FlowNodePatch{Type: &role, RoleID: badRole, RoleKind: &badKind, People: &badPeople},
			"a role ID can only contain"},
		{"role kind before people", made[0], entities.FlowNodePatch{Type: &role, RoleKind: &badKind, People: &badPeople},
			`role kind "other"`},
		{"role people before output", made[0], entities.FlowNodePatch{Type: &role, People: &badPeople, Output: badJSON},
			"each person must be on a single line"},
		{"output after role", made[0], entities.FlowNodePatch{Type: &role, RoleID: strptr("  reviewers  "), Output: badJSON},
			"output is written by a Human or Hybrid task"},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, err := flowNodes.Patch(ctx, test.node.ID, test.patch, nil, "alex")
			if !errors.Is(err, entities.ErrInvalid) || !strings.HasPrefix(err.Error(), test.want) {
				t.Fatalf("patch error = %v, want %q", err, test.want)
			}
			stored, err := flowNodes.Find(ctx, test.node.ID)
			if err != nil {
				t.Fatal(err)
			}
			if stored.Revision != test.node.Revision {
				t.Fatalf("refused patch changed revision from %d to %d", test.node.Revision, stored.Revision)
			}
		})
	}
}
