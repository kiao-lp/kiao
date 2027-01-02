package services_test

import (
	"context"
	"errors"
	"slices"
	"testing"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

func TestSystemScriptHasOneSuccessor(t *testing.T) {
	_, nodes, b := board(t)
	ctx := context.Background()
	made, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
		{Type: "system-script", Title: "Script", Script: "exit 0"}, {Title: "First"}, {Title: "Second"},
	}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	script, first, second := made[0].ID, made[1].ID, made[2].ID
	nexts := []string{first, second}
	if _, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
		{Type: "system-script", Title: "Invalid script", Nexts: nexts},
	}, "alex"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("created script with two successors: %v", err)
	}
	if _, err := nodes.Patch(ctx, script, entities.FlowNodePatch{Nexts: &nexts}, nil, "alex"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("patched script with two successors: %v", err)
	}
	for _, target := range []string{first, second, ""} {
		linked, err := nodes.Chain(ctx, script, target, "alex")
		if err != nil {
			t.Fatal(err)
		}
		want := []string{}
		if target != "" {
			want = append(want, target)
		}
		if !slices.Equal(linked.Successors(), want) {
			t.Fatalf("chaining to %q left successors %v", target, linked.Successors())
		}
	}
}

func TestSinglePredecessorAcrossChainAndPatch(t *testing.T) {
	for _, kind := range []string{"ai", "human", "scheduler", "shutdown"} {
		t.Run(kind, func(t *testing.T) {
			_, nodes, b := board(t)
			ctx := context.Background()
			made, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
				{Title: "First"}, {Title: "Fork", Type: "gateway"}, {Title: "Target", Type: kind},
			}, "alex")
			if err != nil {
				t.Fatal(err)
			}
			if _, err := nodes.Chain(ctx, made[0].ID, made[2].ID, "alex"); err != nil {
				t.Fatal(err)
			}
			if _, err := nodes.Chain(ctx, made[1].ID, made[2].ID, "alex"); !errors.Is(err, entities.ErrInvalid) {
				t.Fatalf("second predecessor = %v", err)
			}
			nexts := []string{made[2].ID}
			if _, err := nodes.Patch(ctx, made[1].ID, entities.FlowNodePatch{Nexts: &nexts}, nil, "alex"); !errors.Is(err, entities.ErrInvalid) {
				t.Fatalf("patched second predecessor = %v", err)
			}
			if _, err := nodes.Chain(ctx, made[0].ID, "", "alex"); err != nil {
				t.Fatal(err)
			}
			if _, err := nodes.Chain(ctx, made[1].ID, made[2].ID, "alex"); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestParallelGatewayJoinCannotBecomeATask(t *testing.T) {
	_, nodes, b := board(t)
	ctx := context.Background()
	made, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
		{Title: "First"}, {Title: "Second"}, {Title: "Join", Type: "gateway"},
	}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	for _, source := range made[:2] {
		if _, err := nodes.Chain(ctx, source.ID, made[2].ID, "alex"); err != nil {
			t.Fatal(err)
		}
	}
	kind := entities.FlowNodeHuman
	if _, err := nodes.Patch(ctx, made[2].ID, entities.FlowNodePatch{Type: &kind}, nil, "alex"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("retyped join = %v", err)
	}
}

func TestPastedJoinIsRejectedAtomically(t *testing.T) {
	_, nodes, b := board(t)
	ctx := context.Background()
	const target = "11111111-1111-4111-8111-111111111111"
	_, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
		{Title: "First", Next: target}, {Title: "Fork", Type: "gateway", Nexts: []string{target}},
		{ID: target, Title: "Target"},
	}, "alex")
	if !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("pasted join = %v", err)
	}
	held, err := nodes.Board(ctx, b.ID)
	if err != nil || len(held) != 0 {
		t.Fatalf("board = %+v, %v", held, err)
	}
}

func TestArchivedStartFreesTheHybridInputAndRestoreChecksIt(t *testing.T) {
	boards, nodes, b := board(t)
	ctx := t.Context()
	made, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
		{Type: "start", Title: "Old", Next: typedID, Archived: true},
		{Type: "start", Title: "New"},
		{ID: typedID, Type: "hybrid", Title: "Preliminary phase"},
	}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	old, current := made[0].ID, made[1].ID
	if next, err := nodes.Next(ctx, old); err != nil || next != nil {
		t.Fatalf("next from an archive = %+v, %v", next, err)
	}
	if _, err := nodes.Chain(ctx, old, typedID, "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("chaining from an archived Start = %v", err)
	}
	if _, err := nodes.Chain(ctx, current, old, "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("chaining into an archive = %v", err)
	}
	if _, err := nodes.Patch(ctx, old, entities.FlowNodePatch{Next: &current}, nil, "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("patching a new link from an archive = %v", err)
	}
	if _, err := nodes.PrepareCreate(ctx, b.ID, []services.NewFlowNodeRequest{{Type: "start", Next: old}}); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("creating a link to an existing archive = %v", err)
	}
	if _, err := nodes.Chain(ctx, current, typedID, "owner"); err != nil {
		t.Fatal(err)
	}
	if next, err := nodes.Next(ctx, current); err != nil || next == nil || next.ID != typedID {
		t.Fatalf("next from the new Start = %+v, %v", next, err)
	}
	if _, err := nodes.PrepareCreate(ctx, b.ID, []services.NewFlowNodeRequest{{Type: "start", Next: typedID}}); err == nil {
		t.Error("two active predecessors passed the preview")
	}
	restore := entities.FlowNodePatch{Archived: new(false)}
	if _, err := nodes.Patch(ctx, old, restore, nil, "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("restoration would add a second predecessor: %v", err)
	}
	if live, err := boards.Contents(ctx, b.ID); err != nil || len(live.FlowNodes) != 2 {
		t.Fatalf("active board = %+v, %v", live, err)
	}
	if stored, err := nodes.Find(ctx, old); err != nil || !stored.Archived || stored.Next != typedID {
		t.Fatalf("failed restore changed the archive: %+v, %v", stored, err)
	}
	if _, err := nodes.Chain(ctx, current, "", "owner"); err != nil {
		t.Fatal(err)
	}
	if restored, err := nodes.Patch(ctx, old, restore, nil, "owner"); err != nil || restored.Archived || restored.Next != typedID {
		t.Fatalf("restore after unlink = %+v, %v", restored, err)
	}
}

func TestArchivedTargetsDropOutOfBranchesAndRoutes(t *testing.T) {
	boards, nodes, b := board(t)
	ctx := t.Context()
	made, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
		{ID: plainID, Type: "exclusive-gateway", Nexts: []string{typedID, schemaID},
			BranchLabels: map[string]string{typedID: "old", schemaID: "live"},
			Routes:       []entities.Route{{Condition: "true", FlowNode: typedID}, {Condition: "false", FlowNode: schemaID}}},
		{ID: typedID, Type: "human"}, {ID: schemaID, Type: "human"},
	}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.Patch(ctx, typedID, entities.FlowNodePatch{Archived: new(true)}, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	decision, err := nodes.Patch(ctx, plainID, entities.FlowNodePatch{Title: new("Decide")}, nil, "owner")
	if err != nil || !slices.Equal(decision.Nexts, []string{schemaID}) || len(decision.BranchLabels) != 1 ||
		decision.BranchLabels[schemaID] != "live" || !slices.Equal(decision.Routes, made[0].Routes[1:]) {
		t.Fatalf("active decision = %+v, %v", decision, err)
	}
	snapshot, err := boards.Snapshot(ctx, b.ID)
	if err != nil || len(snapshot.FlowNodes) != 3 {
		t.Fatalf("backup = %+v, %v", snapshot, err)
	}
	for _, n := range snapshot.FlowNodes {
		if n.ID == plainID && (len(n.BranchLabels) != 2 || !slices.Equal(n.Routes, made[0].Routes)) {
			t.Errorf("lost historical links: %+v", n)
		}
	}
	start := entities.FlowNodeStart
	if _, err := nodes.Patch(ctx, typedID, entities.FlowNodePatch{Type: &start}, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.Patch(ctx, typedID, entities.FlowNodePatch{Archived: new(false)}, nil, "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("restored a Start with a predecessor: %v", err)
	}
}

func TestOnlyLiveBranchesUseCapacity(t *testing.T) {
	_, nodes, b := board(t)
	ctx := t.Context()
	made, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{
		{Type: "limiter", Nexts: []string{typedID, schemaID}},
		{ID: typedID, Type: "human"}, {ID: schemaID, Type: "human", Archived: true}, {ID: plainID, Type: "human"},
	}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	id := made[0].ID
	linked, err := nodes.Chain(ctx, id, plainID, "owner")
	if err != nil || !slices.Equal(linked.Nexts, []string{typedID, plainID}) {
		t.Fatalf("replacement branch = %+v, %v", linked, err)
	}
	if _, err := nodes.Patch(ctx, schemaID, entities.FlowNodePatch{Archived: new(false)}, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.Chain(ctx, id, schemaID, "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("third live branch = %v", err)
	}
}

func TestStoredArchiveLinksStillRequireValidIdentities(t *testing.T) {
	node := entities.FlowNode{ID: "old", BoardID: "source", Type: entities.FlowNodeStart, Archived: true, Next: "missing"}
	if err := entities.ValidateConnectionChanges(nil, []entities.FlowNode{node}); !errors.Is(err, entities.ErrNotFound) {
		t.Fatalf("unresolved reference = %v", err)
	}
	target := entities.FlowNode{ID: "missing", BoardID: "other", Type: entities.FlowNodeHuman}
	if err := entities.ValidateConnectionChanges(nil, []entities.FlowNode{node, target}); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("cross-board reference = %v", err)
	}
}
