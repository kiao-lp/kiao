package postgres

import (
	"encoding/json"
	"errors"
	"slices"
	"testing"

	"kiao/hybridflow-store/core/entities"
)

func TestContextGroupMigrationPreservesWorkflowAndInitializesBoard(t *testing.T) {
	pool := testPoolAtVersion(t, 56)
	ctx := t.Context()
	const boardID = "10000000-0000-4000-8000-000000000001"
	const workflowID = "20000000-0000-4000-8000-000000000001"
	if _, err := pool.Exec(ctx, `INSERT INTO board(id,name,slug,revision) VALUES ($1,'Board','board',7)`, boardID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO workflow(id,board_id,name,revision,runtime_values,workflow_folder,files)
		VALUES ($1,$2,'Work',3,'{"result": false}','/work/{{workflow.id}}','{/source}')`, workflowID, boardID); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err := Migrate(ctx, pool); err != nil {
			t.Fatal(err)
		}
	}
	store := NewBoardStore(pool)
	workflow, err := store.FindWorkflow(ctx, workflowID)
	if err != nil || workflow.BoardID != boardID || workflow.Revision != 3 || workflow.ValuesType != "" || workflow.Values != `{"result": false}` ||
		workflow.Folder != "/work/{{workflow.id}}" || !slices.Equal(workflow.Files, []string{"/source"}) {
		t.Fatalf("migrated workflow = %+v, %v", workflow, err)
	}
	board, err := store.FindBoard(ctx, boardID)
	if err != nil || board.Revision != 7 || board.ValuesType != "" || board.Values != "{}" || board.Folder != "" || len(board.Files) != 0 {
		t.Fatalf("migrated board = %+v, %v", board, err)
	}
	patch := entities.BoardPatch{ContextGroupPatch: entities.ContextGroupPatch{SetValues: map[string]json.RawMessage{
		"issue": json.RawMessage("null"), "flag": json.RawMessage("false"),
	}}}
	updated, err := store.PatchBoard(ctx, boardID, patch, &board.Revision, "editor")
	if err != nil || updated.Values != `{"flag": false, "issue": null}` {
		t.Fatalf("group update = %+v, %v", updated, err)
	}
	patch.SetValues = nil
	patch.RemoveValues = []string{"issue"}
	if _, err := store.PatchBoard(ctx, boardID, patch, &board.Revision, "editor"); !errors.Is(err, entities.ErrConflict) {
		t.Fatalf("stale revision: %v", err)
	}
	updated, err = store.PatchBoard(ctx, boardID, patch, &updated.Revision, "editor")
	if err != nil || updated.Values != `{"flag": false}` {
		t.Fatalf("removing one field = %+v, %v", updated, err)
	}
	valuesType := "30000000-0000-4000-8000-000000000001"
	typePatch := entities.ContextGroupPatch{ValuesType: &valuesType}
	typedBoard, err := store.PatchBoard(ctx, boardID, entities.BoardPatch{ContextGroupPatch: typePatch}, &updated.Revision, "editor")
	if err != nil || typedBoard.ValuesType != valuesType || typedBoard.Values != updated.Values {
		t.Fatalf("assign board type = %+v, %v", typedBoard, err)
	}
	typedWorkflow, err := store.PatchWorkflow(ctx, workflowID, entities.WorkflowPatch{ContextGroupPatch: typePatch}, &workflow.Revision, "editor")
	if err != nil || typedWorkflow.ValuesType != valuesType || typedWorkflow.Values != workflow.Values {
		t.Fatalf("assign workflow type = %+v, %v", typedWorkflow, err)
	}
	if used, err := store.GroupValuesTypeUsed(ctx, valuesType); err != nil || !used {
		t.Fatalf("group values type usage = %v, %v", used, err)
	}
}
