package postgres

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"kiao/hybridflow-store/core/entities"
)

func TestFlowNodeAuditLog(t *testing.T) {
	ctx := t.Context()
	pool := testPoolAtVersion(t, 86)
	const nodeID = "22222222-2222-4222-8222-222222222222"
	_, err := pool.Exec(ctx, `
		INSERT INTO board (id, name, slug) VALUES ('11111111-1111-4111-8111-111111111111', 'Release', 'release');
		INSERT INTO flow_node (id, board_id, title, type, status) VALUES
			('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'Finish', 'shutdown', 'draft');
	`)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	store := NewBoardStore(pool)
	if log, err := store.FlowNodeAuditLog(ctx, nodeID); err != nil || log != "" {
		t.Fatalf("log after migrating an existing node = %q, %v", log, err)
	}

	ready, running, done := entities.StatusReady, entities.StatusRunning, entities.StatusDone
	if _, err := store.PatchFlowNode(ctx, nodeID, entities.FlowNodePatch{Status: &ready}, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err := store.ClaimFlowNode(ctx, nodeID, "run-1", running, "runner", entities.ClaimOptions{}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.ReleaseFlowNode(ctx, nodeID, "run-1", "runner", entities.PlayResult{Status: done}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ClaimFlowNode(ctx, nodeID, "run-2", running, "runner", entities.ClaimOptions{}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ReleaseRun(ctx, "run-2", entities.StatusInterrupted, "runner"); err != nil {
		t.Fatal(err)
	}
	title, archived := "Stop", true
	if _, err := store.PatchFlowNode(ctx, nodeID, entities.FlowNodePatch{Title: &title, Archived: &archived}, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	rolledBack := errors.New("roll back the status write")
	err = inTx(ctx, pool, "owner", func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `UPDATE flow_node SET status = 'error' WHERE id = $1::uuid`, nodeID); err != nil {
			return err
		}
		return rolledBack
	})
	if !errors.Is(err, rolledBack) {
		t.Fatalf("status update rollback: %v", err)
	}

	log, err := store.FlowNodeAuditLog(ctx, nodeID)
	if err != nil {
		t.Fatal(err)
	}
	var transitions []string
	for line := range strings.SplitSeq(log, "\n") {
		stamp, transition, _ := strings.Cut(line, " ")
		if _, err := time.Parse(time.RFC3339Nano, stamp); err != nil || !strings.HasSuffix(stamp, "Z") {
			t.Fatalf("log line has no UTC timestamp: %q", line)
		}
		transitions = append(transitions, transition)
	}
	want := []string{"running → ready", "ready → running", "running → ready", "ready → running"}
	if !slices.Equal(transitions, want) {
		t.Errorf("log transitions = %q, want %q", transitions, want)
	}
}
