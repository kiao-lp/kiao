package postgres

import (
	"testing"

	"kiao/hybridflow-store/core/entities"
)

func TestBoardLinkStyleMigration(t *testing.T) {
	pool := testPoolAtVersion(t, 63)
	ctx := t.Context()
	const id = "10000000-0000-4000-8000-000000000001"
	if _, err := pool.Exec(ctx, "INSERT INTO board(id,name,slug,status,revision) VALUES ($1,'Old','old','blocked',7)", id); err != nil {
		t.Fatal(err)
	}
	if _, err := Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	store := NewBoardStore(pool)
	board, err := store.FindBoard(ctx, id)
	if err != nil || board.LinkStyle != entities.LinkCurves || board.Revision != 7 || board.Status != "blocked" {
		t.Fatalf("migrated board = %+v, %v", board, err)
	}
	style := entities.LinkStraight
	saved, err := store.PatchBoard(ctx, id, entities.BoardPatch{LinkStyle: &style}, &board.Revision, "editor")
	if err != nil || saved.LinkStyle != style || saved.Status != board.Status || saved.Revision != board.Revision+1 {
		t.Fatalf("updated board = %+v, %v", saved, err)
	}
}
