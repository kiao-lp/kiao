package postgres

import (
	"errors"
	"slices"
	"testing"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

func TestRepeatableResultsAndConversationsSurviveBetweenPlays(t *testing.T) {
	boards, nodes, _, _ := wire(t)
	ctx := t.Context()
	board, err := boards.Create(ctx, services.NewBoardRequest{Name: "Repeat review"}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	const joinID = "00000000-0000-4000-8000-000000000010"
	made, err := nodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{
		{Title: "Review", Settings: aiSettings(), ConversationID: "primary", Repeatable: true, Next: joinID},
		{Type: "hybrid", Repeatable: true, Next: joinID},
		{ID: joinID, Type: "gateway"},
		{Type: "system-script", Script: "printf hello"},
	}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	ai, manual := made[0].ID, made[1].ID
	if _, err := nodes.Patch(ctx, joinID, entities.FlowNodePatch{Repeatable: new(false)}, nil, "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("changed fixed repeatability: %v", err)
	}
	if _, err := nodes.Patch(ctx, joinID, entities.FlowNodePatch{Status: new(entities.StatusDone)}, nil, "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("set an incompatible status: %v", err)
	}
	playAI := func(run, chat string) *entities.FlowNode {
		t.Helper()
		node, err := nodes.StartPlay(ctx, ai, run, "owner")
		if err != nil || node.ConversationID() != "" || node.Task.Conversations.Primary != "primary" {
			t.Fatalf("claim = %+v, %v", node, err)
		}
		edit := entities.FlowNodePatch{ExecutionChat: &chat}
		if _, err := nodes.Patch(ctx, ai, edit, nil, "owner", "other"); !errors.Is(err, entities.ErrConflict) {
			t.Fatalf("stale conversation write: %v", err)
		}
		if _, err := nodes.Patch(ctx, ai, edit, nil, "owner", run); err != nil {
			t.Fatal(err)
		}
		node, err = nodes.EndPlay(ctx, ai, run, "owner", entities.PlayResult{Status: entities.StatusDone, Output: "42"})
		if err != nil || node.Status != entities.StatusReady || !node.Completed() || node.Output != "42" ||
			node.ConversationID() != chat || node.Task.Conversations.Primary != "primary" {
			t.Fatalf("completion = %+v, %v", node, err)
		}
		return node
	}
	join := func() error {
		_, err := nodes.StartPlay(ctx, joinID, "join", "owner", true)
		return err
	}
	first := playAI("first", "first-chat")
	if err := join(); !errors.Is(err, entities.ErrParallelGatewayWaiting) {
		t.Fatalf("join before manual completion: %v", err)
	}
	node, err := nodes.Patch(ctx, manual, entities.FlowNodePatch{Status: new(entities.StatusDone), Output: new("true")}, nil, "owner")
	if err != nil || node.Status != entities.StatusReady || node.Completion <= first.Completion || node.Output != "true" {
		t.Fatalf("manual completion = %+v, %v", node, err)
	}
	if err := join(); err != nil {
		t.Fatal(err)
	}
	node, err = nodes.EndPlay(ctx, joinID, "join", "owner", entities.PlayResult{Status: entities.StatusDone})
	if err != nil || node.Status != entities.StatusReady || !node.Completed() {
		t.Fatalf("join completion = %+v, %v", node, err)
	}
	second := playAI("second", "second-chat")
	if second.Completion <= node.Completion || !slices.Equal(second.Task.Conversations.Secondary, []string{"first-chat", "second-chat"}) {
		t.Fatalf("second attempt = %+v, links = %+v", second, second.Task.Conversations)
	}
	if err := join(); !errors.Is(err, entities.ErrParallelGatewayWaiting) {
		t.Fatalf("join with a stale manual result: %v", err)
	}
	if _, err := nodes.StartPlay(ctx, ai, "failure", "owner"); err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.Patch(ctx, ai, entities.FlowNodePatch{ExecutionChat: new("failed-chat")}, nil, "owner", "failure"); err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.EndPlay(ctx, ai, "failure", "owner", entities.PlayResult{Status: entities.StatusError}); err != nil {
		t.Fatal(err)
	}
	for _, chat := range []string{"primary", "second-chat"} {
		if _, err := nodes.Claim(ctx, ai, "failure", "owner", entities.ClaimOptions{ResumeFailedChat: chat}); !errors.Is(err, entities.ErrConflict) {
			t.Fatalf("retry with %s: %v", chat, err)
		}
	}
	if _, err := nodes.Claim(ctx, ai, "failure", "owner", entities.ClaimOptions{ResumeFailedChat: "failed-chat"}); err != nil {
		t.Fatal(err)
	}

	script := made[3].ID
	if _, err := nodes.StartPlay(ctx, script, "script", "owner"); err != nil {
		t.Fatal(err)
	}
	finished, err := nodes.EndPlay(ctx, script, "script", "owner", entities.PlayResult{Status: entities.StatusDone})
	if err != nil || finished.Repeatable || finished.Status != entities.StatusDone || finished.Completion <= 0 {
		t.Fatalf("non-repeatable script = %+v, %v", finished, err)
	}
	changed, err := nodes.Patch(ctx, script, entities.FlowNodePatch{Repeatable: new(true)}, nil, "owner")
	if err != nil || !changed.Repeatable || changed.Status != entities.StatusDone || changed.Completion != finished.Completion {
		t.Fatalf("repeatability edit = %+v, %v", changed, err)
	}
}

func TestRepeatableMigrationPreservesCompletedInputs(t *testing.T) {
	ctx := t.Context()
	pool := testPoolAtVersion(t, 88)
	_, err := pool.Exec(ctx, `
		INSERT INTO board (id, name, slug) VALUES (gen_random_uuid(), 'Legacy', 'legacy');
		INSERT INTO flow_node (id, board_id, title, type, status, run_id, claimed_at, output, script_type, timeout_seconds)
		SELECT gen_random_uuid(), board.id, kind, kind, legacy.status, owner_run,
			CASE WHEN owner_run IS NOT NULL THEN now() END, output::jsonb,
			CASE WHEN kind = 'system-script' THEN 'system' ELSE '' END,
			CASE WHEN kind = 'system-script' THEN 60 ELSE 0 END FROM board
			CROSS JOIN (VALUES
				('scheduler', 'done', 'scheduler-run', '7'),
				('start', 'interrupted', NULL, NULL),
				('system-script', 'done', NULL, '8')
			) AS legacy(kind, status, owner_run, output)`)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	var boardID string
	if err := pool.QueryRow(ctx, `SELECT id::text FROM board WHERE slug = 'legacy'`).Scan(&boardID); err != nil {
		t.Fatal(err)
	}
	nodes, err := NewBoardStore(pool).ListFlowNodes(ctx, boardID)
	if err != nil || len(nodes) != 3 {
		t.Fatalf("read migrated nodes: %+v, %v", nodes, err)
	}
	for _, node := range nodes {
		switch node.Type {
		case entities.FlowNodeScheduler:
			if !node.Repeatable || node.Status != entities.StatusReady || !node.Completed() ||
				node.RunID != "scheduler-run" || node.Output != "7" {
				t.Errorf("scheduler = %+v", node)
			}
		case entities.FlowNodeStart:
			if !node.Repeatable || node.Status != entities.StatusReady || node.Completed() {
				t.Errorf("start = %+v", node)
			}
		case entities.FlowNodeSystemScript:
			if node.Repeatable || node.Status != entities.StatusDone || !node.Completed() || node.Output != "8" {
				t.Errorf("script = %+v", node)
			}
		}
	}
}
