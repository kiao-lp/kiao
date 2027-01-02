package postgres

import (
	"testing"

	"kiao/hybridflow-store/core/entities"
)

func TestBoardCardDisplayMigration(t *testing.T) {
	pool := testPoolAtVersion(t, 78)
	ctx := t.Context()
	const id = "10000000-0000-4000-8000-000000000001"
	if _, err := pool.Exec(ctx, "INSERT INTO board(id,name,slug,revision) VALUES ($1,'Old','old',7)", id); err != nil {
		t.Fatal(err)
	}
	if _, err := Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	store := NewBoardStore(pool)
	board, err := store.FindBoard(ctx, id)
	if err != nil || !board.ShowStatuses || !board.ShowAgents || !board.ShowSchemaLinks || board.Revision != 7 {
		t.Fatalf("migrated board = %+v, %v", board, err)
	}
	saved, err := store.PatchBoard(ctx, id, entities.BoardPatch{ShowStatuses: new(false)}, &board.Revision, "editor")
	if err != nil || saved.ShowStatuses || !saved.ShowAgents || !saved.ShowSchemaLinks || saved.Revision != board.Revision+1 {
		t.Fatalf("updated board = %+v, %v", saved, err)
	}
	hidden, err := store.PatchBoard(ctx, id, entities.BoardPatch{ShowSchemaLinks: new(false)}, &saved.Revision, "editor")
	if err != nil || hidden.ShowSchemaLinks || hidden.ShowStatuses || !hidden.ShowAgents {
		t.Fatalf("hidden schema links = %+v, %v", hidden, err)
	}
}
