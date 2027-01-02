package postgres

import "testing"

func TestHumanTaskAssigneeMigrationPreservesExistingWork(t *testing.T) {
	pool := testPoolAtVersion(t, 69)
	ctx := t.Context()
	const boardID = "10000000-0000-4000-8000-000000000001"
	const nodeID = "20000000-0000-4000-8000-000000000001"
	if _, err := pool.Exec(ctx, `INSERT INTO board(id, name, slug) VALUES ($1, 'Review', 'review')`, boardID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO flow_node(id, board_id, title, type, status, revision)
		VALUES ($1, $2, 'Approve', 'human', 'todo', 7)`, nodeID, boardID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO task(flow_node_id, body) VALUES ($1, 'Review the proposal')`, nodeID); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err := Migrate(ctx, pool); err != nil {
			t.Fatal(err)
		}
	}
	node, err := NewBoardStore(pool).FindFlowNode(ctx, nodeID)
	if err != nil {
		t.Fatal(err)
	}
	if node.Title != "Approve" || node.Status != "todo" || node.Revision != 7 ||
		node.Task == nil || node.Task.Body != "Review the proposal" || node.Task.Assignee != "" {
		t.Fatalf("migrated human task = %+v, task %+v", node, node.Task)
	}
}
