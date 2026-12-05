package postgres

import (
	"context"
	"errors"
	"maps"
	"slices"
	"testing"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

func TestSystemScriptSettingsAndManualClaims(t *testing.T) {
	boards, nodes, store, _ := wire(t)
	ctx := context.Background()
	board, err := boards.Create(ctx, services.NewBoardRequest{Name: "Scripts"}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	ids := uuidIDs{store: store}
	id, review, other := ids.NewID(), ids.NewID(), ids.NewID()
	routes := []entities.Route{{Condition: "0", FlowNode: review}, {Condition: "7", FlowNode: review}}
	source := "printf 'first\\n'\nexit 7\n"
	environment := map[string]string{"TOKEN": "{{credential.PI_KEY.example.secret}}", "SCOPE": "{{workflow.scope}}"}
	if _, err := nodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{
		{ID: id, Type: "system-script", Script: source, Environment: environment, Nexts: []string{review}, Routes: routes},
		{ID: review, Title: "Review"}, {ID: other, Title: "Done"},
	}, "alex"); err != nil {
		t.Fatal(err)
	}

	assertSettings := func(wantType entities.FlowNodeType, wantSource string, wantTimeout int, wantRoutes []entities.Route, wantEnvironment map[string]string) {
		t.Helper()
		got, err := nodes.Find(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		if got.Type != wantType || got.Script != wantSource || got.TimeoutSeconds != wantTimeout ||
			!slices.Equal(got.Routes, wantRoutes) || !maps.Equal(got.Environment, wantEnvironment) {
			t.Fatalf("persisted node type %s, source %q, timeout %d, routes %v, environment %v", got.Type, got.Script, got.TimeoutSeconds, got.Routes, got.Environment)
		}
	}
	assertSettings(entities.FlowNodeSystemScript, source, 300, routes, environment)
	invalidNexts := []string{review, other}
	if _, err := store.PatchFlowNode(ctx, id, entities.FlowNodePatch{Nexts: &invalidNexts}, nil, "alex"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("the database accepted two successors: %v", err)
	}
	timeout := 19
	if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{TimeoutSeconds: &timeout}, nil, "alex"); err != nil {
		t.Fatal(err)
	}
	duplicate := []entities.Route{{Condition: "7", FlowNode: review}, {Condition: "07", FlowNode: review}}
	for _, patch := range []entities.FlowNodePatch{{Routes: &duplicate}, {TimeoutSeconds: new(0)},
		{Environment: map[string]string{"BAD=NAME": "value"}}, {Environment: map[string]string{"TOKEN": "\x00"}},
	} {
		if _, err := nodes.Patch(ctx, id, patch, nil, "alex"); !errors.Is(err, entities.ErrInvalid) {
			t.Fatalf("invalid patch accepted: %v", err)
		}
	}
	assertSettings(entities.FlowNodeSystemScript, source, timeout, routes, environment)
	if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{Environment: map[string]string{}}, nil, "alex"); err != nil {
		t.Fatal(err)
	}
	assertSettings(entities.FlowNodeSystemScript, source, timeout, routes, nil)
	if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{Environment: environment}, nil, "alex"); err != nil {
		t.Fatal(err)
	}

	if _, err := nodes.StartPlay(ctx, id, "first-run", "alex", true); err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.StartPlay(ctx, id, "duplicate-run", "alex"); !errors.Is(err, entities.ErrFlowNodeHeld) {
		t.Fatalf("second claim while held: %v", err)
	}
	for _, status := range []entities.FlowNodeStatus{entities.StatusError, entities.StatusInterrupted} {
		if _, err := nodes.EndPlay(ctx, id, "first-run", "alex", entities.PlayResult{Status: status}); err != nil {
			t.Fatal(err)
		}
		if _, err := nodes.StartPlay(ctx, id, "arrival", "alex", true); !errors.Is(err, entities.ErrInvalid) {
			t.Fatalf("arrival could claim a script at %s: %v", status, err)
		}
		if _, err := nodes.StartPlay(ctx, id, "first-run", "alex"); err != nil {
			t.Fatalf("explicit replay at %s: %v", status, err)
		}
	}
	if _, err := nodes.EndPlay(ctx, id, "first-run", "alex", entities.PlayResult{Status: entities.StatusDone}); err != nil {
		t.Fatal(err)
	}
	choose := entities.FlowNodeExclusiveGateway
	if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{Type: &choose}, nil, "alex"); err != nil {
		t.Fatal(err)
	}
	assertSettings(choose, "", 0, nil, nil)
}
