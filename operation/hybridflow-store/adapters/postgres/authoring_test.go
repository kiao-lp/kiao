package postgres

import (
	"context"
	"errors"
	"testing"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

func TestBoardInstanceKeepsGroupBoundariesAndCrossGroupLinks(t *testing.T) {
	boards, nodes, _, _ := wire(t)
	ctx := context.Background()
	groups := []services.NewWorkflowRequest{{ID: "group", Name: "Prepare"}, {ID: "empty", Name: "Archive"}}
	source := []services.NewFlowNodeRequest{
		{ID: "start", Type: "start", Workflow: "group", Next: "review"},
		{ID: "review", Type: "human", Title: "Review", Body: "Read the blue brief", Tags: []string{"QA"}},
	}
	board, workflows, copied, err := nodes.PasteBoard(ctx, boards, services.NewBoardRequest{Name: "Release"}, groups, source, "tester")
	if err != nil {
		t.Fatal(err)
	}
	if len(workflows) != 2 || len(copied) != 2 {
		t.Fatalf("copied groups %v, nodes %v", workflows, copied)
	}
	start, err := nodes.Find(ctx, copied[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if start.WorkflowID != workflows[0].ID || start.Next != copied[1].ID || copied[1].WorkflowID != "" {
		t.Fatalf("invalid membership or cross-group link: %+v", start)
	}

	hits, err := boards.Search(ctx, entities.BoardSearch{Board: board.Slug, Query: "BLUE", Tag: "qa", Kind: "card", Limit: 5})
	if err != nil || len(hits) != 1 || hits[0].ID != copied[1].ID {
		t.Fatalf("filtered search = %v, %v", hits, err)
	}

	// Insert a role collision after the board and groups would have been written.
	_, _, _, err = nodes.PasteBoard(ctx, boards, services.NewBoardRequest{Name: "Duplicate roles"}, groups, []services.NewFlowNodeRequest{
		{ID: "a", Type: "role", RoleID: "editors"}, {ID: "b", Type: "role", RoleID: "editors"},
	}, "tester")
	if !errors.Is(err, entities.ErrConflict) {
		t.Fatalf("duplicate roles: %v", err)
	}
	if _, err := boards.Find(ctx, "duplicate-roles"); !errors.Is(err, entities.ErrNotFound) {
		t.Fatalf("partial board remains: %v", err)
	}
}

func TestLayoutRollsBackEarlierMovesOnStaleRevision(t *testing.T) {
	boards, nodes, store, _ := wire(t)
	ctx := context.Background()
	board, err := boards.Create(ctx, services.NewBoardRequest{Name: "Layout"}, "tester")
	if err != nil {
		t.Fatal(err)
	}
	ids := uuidIDs{store: store}
	a, b := ids.NewID(), ids.NewID()
	if b < a {
		a, b = b, a
	}
	created, err := nodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{{ID: a, Type: "human", Title: "Review"}, {ID: b, Type: "role", RoleID: "editor"}}, "tester")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.PrepareCreate(ctx, board.ID, []services.NewFlowNodeRequest{{Type: "role", RoleID: "editor"}}); !errors.Is(err, entities.ErrConflict) {
		t.Fatalf("validation ignored existing role: %v", err)
	}
	moves := []entities.CardPlacement{{ID: a, Revision: created[0].Revision, Spot: entities.Spot{X: 10, Y: 20}, Size: &entities.Size{W: 240}}, {ID: b, Revision: created[1].Revision + 1, Spot: entities.Spot{X: 400, Y: 20}}}
	if err := boards.PlaceCards(ctx, board.Slug, moves, "tester"); !errors.Is(err, entities.ErrConflict) {
		t.Fatalf("stale move: %v", err)
	}
	first, err := nodes.Find(ctx, a)
	if err != nil || first.Spot != nil || first.Revision != created[0].Revision {
		t.Fatalf("partial layout: %+v, %v", first, err)
	}
	moves[1].Revision = created[1].Revision
	if err := boards.PlaceCards(ctx, board.ID, moves, "tester"); err != nil {
		t.Fatal(err)
	}
	first, err = nodes.Find(ctx, a)
	if err != nil || first.Spot == nil || *first.Spot != moves[0].Spot || first.Size == nil || *first.Size != *moves[0].Size || first.Title != "Review" {
		t.Fatalf("persisted layout: %+v, %v", first, err)
	}
}
