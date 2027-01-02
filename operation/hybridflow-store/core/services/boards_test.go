package services_test

import (
	"context"
	"errors"
	"testing"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

func TestCreateBoardIsANameAndAHandle(t *testing.T) {
	boards, _, _, _ := newCore()
	board, err := boards.Create(context.Background(), services.NewBoardRequest{Name: "Major"}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	if board.Slug != "major" {
		t.Errorf("slug = %q, want %q", board.Slug, "major")
	}
	if board.Name != "Major" || board.Revision != 1 {
		t.Errorf("board = %+v, want the name at revision 1", board)
	}
}

// Two names that slug onto one handle are both accepted, and the second is reachable at a handle of
// its own: a URL that opens the wrong board is worse than an ugly one.
func TestCreateBoardWorksAroundATakenHandle(t *testing.T) {
	boards, _, _, _ := newCore()
	ctx := context.Background()
	first, err := boards.Create(ctx, services.NewBoardRequest{Name: "Tech Debt"}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	second, err := boards.Create(ctx, services.NewBoardRequest{Name: "tech debt!"}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	if first.Slug != "tech-debt" || second.Slug != "tech-debt-2" {
		t.Errorf("slugs = %q and %q", first.Slug, second.Slug)
	}
	found, err := boards.Find(ctx, "tech-debt-2")
	if err != nil || found.ID != second.ID {
		t.Errorf("Find(%q) = %v, %v", "tech-debt-2", found, err)
	}
}

func TestCreateBoardRefusesADuplicateName(t *testing.T) {
	boards, _, _, _ := newCore()
	ctx := context.Background()
	if _, err := boards.Create(ctx, services.NewBoardRequest{Name: "Major"}, "alex"); err != nil {
		t.Fatal(err)
	}
	_, err := boards.Create(ctx, services.NewBoardRequest{Name: "Major"}, "alex")
	if !errors.Is(err, entities.ErrNameTaken) {
		t.Errorf("second Major = %v, want ErrNameTaken", err)
	}
}

// A rename leaves the handle alone: the slug is what a bookmark and a pasted link hold.
func TestRenamingABoardKeepsItsURL(t *testing.T) {
	boards, _, _, _ := newCore()
	ctx := context.Background()
	board, err := boards.Create(ctx, services.NewBoardRequest{Name: "Major"}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	name := "Majeur"
	renamed, err := boards.Patch(ctx, board.Slug, entities.BoardPatch{Name: &name}, &board.Revision, "alex")
	if err != nil {
		t.Fatal(err)
	}
	if renamed.Name != name || renamed.Slug != "major" {
		t.Errorf("renamed to %q at %q, want the handle to stay %q", renamed.Name, renamed.Slug, "major")
	}
}

func TestPatchBoardRefusesAStaleRevision(t *testing.T) {
	boards, _, _, _ := newCore()
	ctx := context.Background()
	board, err := boards.Create(ctx, services.NewBoardRequest{Name: "Major"}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	stale := board.Revision
	name := "Once"
	if _, err := boards.Patch(ctx, board.ID, entities.BoardPatch{Name: &name}, &stale, "alex"); err != nil {
		t.Fatal(err)
	}
	name = "Twice"
	_, err = boards.Patch(ctx, board.ID, entities.BoardPatch{Name: &name}, &stale, "someone")
	if !errors.Is(err, entities.ErrConflict) {
		t.Errorf("second write from the same revision = %v, want ErrConflict", err)
	}
}

// Deleting a board takes its flow nodes with it: they belong to no other board.
func TestDeletingABoardTakesItsFlowNodesWithIt(t *testing.T) {
	boards, flowNodes, _, _ := newCore()
	ctx := context.Background()
	board, err := boards.Create(ctx, services.NewBoardRequest{Name: "Major"}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	made, err := flowNodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{{Title: "Write it"}}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	if err := boards.Delete(ctx, board.ID, "alex"); err != nil {
		t.Fatal(err)
	}
	if _, err := flowNodes.Find(ctx, made[0].ID); !errors.Is(err, entities.ErrNotFound) {
		t.Errorf("the flow node survived its board: %v", err)
	}
}

func TestBoardDefaultsAreCopiedOnlyToNewAITasks(t *testing.T) {
	ctx := t.Context()
	boards, nodes, b := board(t)
	defaults := entities.AIDefaults{
		AgentSelection: entities.AgentSelection{Agent: testAgentID, Harness: "pi", ProfileID: "work", Model: "alpha"},
		Effort:         "high", Permission: "manual",
	}
	if _, err := boards.Patch(ctx, b.ID, entities.BoardPatch{AIDefaults: &defaults}, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	requests := []services.NewFlowNodeRequest{
		{Type: "ai", Settings: entities.TaskSettings{Folder: "/here"}},
		{Type: "human"}, {}, {Type: "note"},
		{Type: "ai", Settings: entities.TaskSettings{Effort: "low", Permission: "manualLive"}},
		{Type: "ai", Settings: entities.TaskSettings{Agent: testAgentID, Harness: "claude", Model: "beta"}},
		{Type: "ai", Settings: entities.TaskSettings{ProfileID: "personal"}},
	}
	made, err := nodes.Create(ctx, b.ID, requests, "owner")
	if err != nil {
		t.Fatal(err)
	}
	if s := made[0].Settings(); s.Selection() != defaults.AgentSelection || s.Effort != "high" || s.Permission != "manual" || s.Folder != "/here" {
		t.Fatalf("default settings = %+v", s)
	}
	if !made[1].Settings().Empty() || made[2].Type != entities.FlowNodeHuman || !made[2].Settings().Empty() || made[3].Task != nil {
		t.Fatal("defaults affected a human task or a note")
	}
	if s := made[4].Settings(); s.Effort != "low" || s.Permission != "manualLive" || s.Agent != testAgentID {
		t.Fatalf("explicit choices were lost: %+v", s)
	}
	if s := made[5].Settings(); s.Harness != "claude" || s.Model != "beta" || s.ProfileID != "" || s.Effort != "" {
		t.Fatalf("incompatible selection: %+v", s)
	}
	if s := made[6].Settings(); s.Agent != testAgentID || s.Harness != "pi" || s.ProfileID != "personal" || s.Model != "" || s.Effort != "" {
		t.Fatalf("incompatible profile: %+v", s)
	}
	if _, err := boards.Patch(ctx, b.ID, entities.BoardPatch{AIDefaults: &entities.AIDefaults{}}, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	old, err := nodes.Find(ctx, made[0].ID)
	if err != nil || old.Settings().Selection() != defaults.AgentSelection {
		t.Fatalf("existing task = %+v, %v", old, err)
	}
	preview, err := nodes.PrepareCreate(ctx, b.ID, requests[:1])
	if err != nil || preview[0].Settings().Agent != "" {
		t.Fatalf("cleared defaults = %+v, %v", preview, err)
	}
}
