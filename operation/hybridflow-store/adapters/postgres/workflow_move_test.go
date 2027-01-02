package postgres

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

func TestMoveWorkflowKeepsStateAndPublishesBothBoards(t *testing.T) {
	boards, nodes, store, changes := wire(t)
	ctx := t.Context()
	actor := "alex"
	makeBoard := func(name string) string {
		t.Helper()
		board, err := boards.Create(ctx, services.NewBoardRequest{Name: name}, actor)
		if err != nil {
			t.Fatal(err)
		}
		return board.ID
	}
	source, destination := makeBoard("Source"), makeBoard("Destination")
	workflows := services.NewWorkflows(store, store, realClock{}, uuidIDs{store: store})
	workflow, err := workflows.Create(ctx, source, services.NewWorkflowRequest{Name: "Release"}, actor)
	if err != nil {
		t.Fatal(err)
	}
	move := func() error { return workflows.Move(ctx, workflow.ID, source, destination, actor) }
	makeNodes := func(boardID string, requests ...services.NewFlowNodeRequest) []entities.FlowNode {
		t.Helper()
		made, err := nodes.Create(ctx, boardID, requests, actor)
		if err != nil {
			t.Fatal(err)
		}
		return made
	}
	review := makeNodes(source,
		services.NewFlowNodeRequest{Title: "Review", Workflow: workflow.ID, Type: "ai", Settings: aiSettings(), ConversationID: "chat"},
		services.NewFlowNodeRequest{Title: "Reviewer", Workflow: workflow.ID, Type: "role", RoleID: "reviewer"})[0]
	archived := makeNodes(source, services.NewFlowNodeRequest{Title: "History", Workflow: workflow.ID, Type: "human", Archived: true,
		Spot: &entities.Spot{X: 900, Y: 800}, Status: "running"})[0]
	start := makeNodes(source, services.NewFlowNodeRequest{Type: "start", Next: review.ID})[0]
	role := makeNodes(destination, services.NewFlowNodeRequest{Title: "Other reviewer", Type: "role", RoleID: "reviewer"})[0]

	if _, err := nodes.StartPlay(ctx, review.ID, "run", actor); err != nil {
		t.Fatal(err)
	}
	if err := move(); !errors.Is(err, entities.ErrConflict) || !strings.Contains(err.Error(), "running nodes") {
		t.Fatalf("move during a run = %v", err)
	}
	if _, err := nodes.EndPlay(ctx, review.ID, "run", actor, entities.PlayResult{Status: entities.StatusDone, Output: `true`}); err != nil {
		t.Fatal(err)
	}
	executions := NewExecutionStore(store.pool)
	if err := executions.RecordExecution(ctx, entities.TaskExecution{ID: "previous-turn", FlowNodeID: review.ID,
		ConversationID: "chat", TurnID: "turn", Harness: "codex", Model: "gpt-6", Effort: "medium",
		Agent: entities.ExecutedAgent{AgentID: testAgentID, Commit: strings.Repeat("a", 40)}, At: time.Now()}); err != nil {
		t.Fatal(err)
	}
	before, err := changes.Latest(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := move(); !errors.Is(err, entities.ErrConflict) {
		t.Fatalf("move with a role collision = %v", err)
	}
	if after, err := changes.Latest(ctx); err != nil || after != before {
		t.Fatalf("failed move published changes: %d to %d, %v", before, after, err)
	}
	if stayed, err := nodes.Find(ctx, start.ID); err != nil || stayed.Next != review.ID {
		t.Fatalf("failed move detached source link: %+v, %v", stayed, err)
	}
	if err := nodes.Delete(ctx, []string{role.ID}, actor); err != nil {
		t.Fatal(err)
	}
	if err := move(); err != nil {
		t.Fatal(err)
	}
	if got, err := nodes.Find(ctx, review.ID); err != nil || got.BoardID != destination || got.WorkflowID != workflow.ID ||
		got.Status != entities.StatusDone || got.Output != "true" || got.ConversationID() != "chat" {
		t.Fatalf("moved flow node = %+v, %v", got, err)
	}
	if got, err := nodes.Find(ctx, archived.ID); err != nil || got.BoardID != source || got.WorkflowID != "" || !got.Archived || *got.Spot != *archived.Spot {
		t.Fatalf("archived history on source = %+v, %v", got, err)
	}
	if history, err := executions.Executions(ctx, review.ID); err != nil || len(history) != 1 || history[0].ID != "previous-turn" {
		t.Fatalf("flow node execution history = %+v, %v", history, err)
	}
	if _, err := nodes.Claim(ctx, review.ID, "stale", actor, entities.ClaimOptions{BoardID: source}); !errors.Is(err, entities.ErrNotFound) {
		t.Fatalf("claim from the previous board = %v", err)
	}
	for board, kind := range map[string]string{source: entities.ChangeDeleted, destination: entities.ChangeUpdated} {
		feed, _, err := changes.Since(ctx, before, board, 100)
		if err != nil || !slices.ContainsFunc(feed, func(change entities.Change) bool {
			return change.WorkflowID == workflow.ID && change.Kind == kind && change.Actor == actor
		}) {
			t.Fatalf("workflow move event on %s = %+v, %v", board, feed, err)
		}
	}
	if err := move(); err != nil {
		t.Fatalf("retry after success: %v", err)
	}
}
