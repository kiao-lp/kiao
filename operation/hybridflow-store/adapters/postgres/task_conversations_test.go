package postgres

import (
	"context"
	"fmt"
	"slices"
	"testing"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

func TestTaskConversationsShareTheNodeRevisionAndKeepConcurrentAdds(t *testing.T) {
	ctx := context.Background()
	boards, nodes, store, _ := wire(t)
	board, err := boards.Create(ctx, services.NewBoardRequest{Name: "Conversations"}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	made, err := nodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{
		{Title: "Review", Settings: aiSettings(), ConversationID: "original", Status: "done"},
		{Type: "human", Archived: true, SecondaryConversationIDs: []string{"original", "original", ""}},
	}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	id := made[0].ID
	owners, err := nodes.ConversationTasks(ctx, "original")
	if err != nil || len(owners) != 2 ||
		!slices.Contains(owners, entities.ConversationTask{Board: board.Slug, FlowNodeID: id, Title: made[0].Title}) ||
		!slices.Contains(owners, entities.ConversationTask{Board: board.Slug, FlowNodeID: made[1].ID, Title: made[1].Title}) {
		t.Fatalf("task references = %+v, %v", owners, err)
	}
	change := func(action, chat string, revision *int64) (*entities.FlowNode, error) {
		return nodes.Patch(ctx, id, entities.FlowNodePatch{Conversation: &entities.ConversationEdit{Action: action, ID: chat}}, revision, "owner")
	}
	const count = 8
	results := make(chan error, count)
	for n := range count {
		go func() {
			_, err := change(entities.AddConversation, fmt.Sprint(n), nil)
			results <- err
		}()
	}
	for range count {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	if _, err := change(entities.PromoteConversation, "0", &made[0].Revision); err == nil {
		t.Fatal("promoted at a stale node revision")
	}
	node, err := change(entities.PromoteConversation, "0", nil)
	if err != nil || node.ConversationID() != "0" || len(node.Task.Conversations.Secondary) != count ||
		!slices.Contains(node.Task.Conversations.Secondary, "original") {
		t.Fatalf("promotion = %+v, %v", node, err)
	}
	node, err = change(entities.DemoteConversation, "0", &node.Revision)
	if err != nil || node.ConversationID() != "" || len(node.Task.Conversations.Secondary) != count+1 {
		t.Fatalf("demotion = %+v, %v", node, err)
	}
	if _, err := change(entities.PromoteConversation, "missing", nil); err == nil {
		t.Fatal("promoted an unlinked conversation")
	}
	node, err = nodes.Find(ctx, id)
	if err != nil || node.Revision != made[0].Revision+count+2 {
		t.Fatalf("revision after failed promotion = %+v, %v", node, err)
	}
	if _, err := change(entities.PromoteConversation, "1", nil); err != nil {
		t.Fatal(err)
	}
	node, err = store.ClaimFlowNode(ctx, id, "replay", entities.StatusRunning, "runner", entities.ClaimOptions{})
	if err != nil || node.ConversationID() != "" || node.Task.Conversations.Contains("1") || len(node.Task.Conversations.Secondary) != count {
		t.Fatalf("replay = %+v, %v", node, err)
	}

	for range 2 {
		if err := nodes.UnlinkConversation(ctx, "original", "owner"); err != nil {
			t.Fatal(err)
		}
	}
	other, err := nodes.Find(ctx, made[1].ID)
	if err != nil || other.Revision != made[1].Revision+1 || other.Task.Conversations.Contains("original") {
		t.Fatalf("archived reference = %+v, %v", other, err)
	}
	refs, err := nodes.TaskConversationIDs(ctx)
	if err != nil || len(refs) != count-1 || slices.Contains(refs, "original") {
		t.Fatalf("global references = %v, %v", refs, err)
	}
	if owners, err := nodes.ConversationTasks(ctx, "original"); err != nil || len(owners) != 0 {
		t.Fatalf("task references after deletion = %+v, %v", owners, err)
	}
}

func TestTaskConversationMigrationPreservesSharedAndEmptyLegacyLinks(t *testing.T) {
	ctx := context.Background()
	pool := testPoolAtVersion(t, 57)
	if _, err := pool.Exec(ctx, `
		INSERT INTO board (id, name, slug) VALUES (gen_random_uuid(), 'Legacy', 'legacy');
		INSERT INTO flow_node (id, board_id, title, type, archived)
		SELECT gen_random_uuid(), id, title, 'human', title = 'archived' FROM board
			CROSS JOIN (VALUES ('active'), ('archived'), ('empty'), ('unset')) AS names(title);
		INSERT INTO task (flow_node_id, conversation_id)
		SELECT id, CASE title WHEN 'empty' THEN '' WHEN 'unset' THEN NULL ELSE 'shared' END FROM flow_node`); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err := Migrate(ctx, pool); err != nil {
			t.Fatal(err)
		}
	}
	var primaries, total int
	if err := pool.QueryRow(ctx, `SELECT count(*) FILTER (WHERE is_primary AND conversation_id = 'shared'), count(*)
		FROM task_conversation`).Scan(&primaries, &total); err != nil || primaries != 2 || total != 2 {
		t.Fatalf("migrated %d primary links out of %d, %v", primaries, total, err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO task_conversation (flow_node_id, conversation_id, is_primary)
		SELECT id, 'another', true FROM flow_node WHERE title = 'active'`); err == nil {
		t.Fatal("database accepted a second primary for one task")
	}
	if _, err := pool.Exec(ctx, `DELETE FROM flow_node WHERE title = 'active'`); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM task_conversation`).Scan(&total); err != nil || total != 1 {
		t.Fatalf("links after deleting one of two tasks = %d, %v", total, err)
	}
}

func TestBoardConversationLinksShareTheBoardRevision(t *testing.T) {
	ctx := t.Context()
	boards, nodes, store, _ := wire(t)
	b, err := boards.Create(ctx, services.NewBoardRequest{Name: "Board chats"}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	defaults := entities.AIDefaults{AgentSelection: entities.AgentSelection{Agent: testAgentID, Harness: "claude", Model: "opus"}, Effort: "high", Permission: "manual"}
	saved, err := boards.Patch(ctx, b.ID, entities.BoardPatch{AIDefaults: &defaults}, &b.Revision, "owner")
	if err != nil || saved.AIDefaults != defaults {
		t.Fatalf("saved defaults = %+v, %v", saved, err)
	}
	edit := func(action, id string, revision *int64) (*entities.Board, error) {
		return boards.Patch(ctx, b.ID, entities.BoardPatch{Conversation: &entities.ConversationEdit{Action: action, ID: id}}, revision, "owner")
	}
	const count = 5
	done := make(chan error, count)
	for i := range count {
		go func() {
			_, err := edit("add", fmt.Sprint(i), nil)
			done <- err
		}()
	}
	for range count {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	if _, err := edit("promote", "0", &saved.Revision); err == nil {
		t.Fatal("stale promotion succeeded")
	}
	if _, err := edit("promote", "missing", nil); err == nil {
		t.Fatal("missing conversation promoted")
	}
	for _, id := range []string{"0", "1"} {
		updated, err := edit("promote", id, nil)
		if err != nil || updated.Conversations.Primary != id || len(updated.Conversations.Secondary) != count-1 {
			t.Fatalf("promotion = %+v, %v", updated, err)
		}
	}
	detail, err := boards.Contents(ctx, b.Slug)
	if err != nil || len(detail.FlowNodes) != 0 || detail.Board.Revision != saved.Revision+count+2 ||
		detail.Board.AIDefaults != defaults || !slices.Equal(detail.Board.Conversations.IDs(), []string{"1", "0", "2", "3", "4"}) {
		t.Fatalf("board = %+v, %v", detail, err)
	}
	if _, err := nodes.Create(ctx, b.ID, []services.NewFlowNodeRequest{{Type: "human", ConversationID: "1"}}, "owner"); err != nil {
		t.Fatal(err)
	}
	if err := store.UnlinkConversation(ctx, "1", "owner"); err != nil {
		t.Fatal(err)
	}
	detail, err = boards.Contents(ctx, b.ID)
	if err != nil || detail.Board.Conversations.Primary != "" || detail.Board.Revision != saved.Revision+count+3 ||
		detail.FlowNodes[0].ConversationID() != "" {
		t.Fatalf("unlinked = %+v, %v", detail, err)
	}
	if ids, err := boards.BoardConversationIDs(ctx); err != nil || !slices.Equal(ids, []string{"0", "2", "3", "4"}) {
		t.Fatalf("ids = %v, %v", ids, err)
	}
	if err := boards.Delete(ctx, b.ID, "owner"); err != nil {
		t.Fatal(err)
	}
	if ids, err := boards.BoardConversationIDs(ctx); err != nil || len(ids) != 0 {
		t.Fatalf("after removal = %v, %v", ids, err)
	}
}

func TestPastedAITaskInheritsBoardDefaults(t *testing.T) {
	ctx := t.Context()
	boards, nodes, _, _ := wire(t)
	defaults := entities.AIDefaults{AgentSelection: entities.AgentSelection{Agent: testAgentID, Harness: "claude", Model: "opus"}, Effort: "high", Permission: "manual"}
	b, err := boards.Create(ctx, services.NewBoardRequest{Name: "Copy", AIDefaults: defaults}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	copied, err := nodes.PasteCards(ctx, b.ID, "", []services.NewFlowNodeRequest{{ID: "source", Type: "ai"}}, nil, "owner")
	if err != nil || copied[0].Settings().Selection() != defaults.AgentSelection {
		t.Fatalf("pasted task = %+v, %v", copied, err)
	}
}
