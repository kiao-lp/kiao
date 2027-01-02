package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

func TestCardTestCampaignKeepsEarlierEvidenceAndCaseSnapshots(t *testing.T) {
	_, boards, nodes, store, _ := wireUsage(t)
	ctx := context.Background()
	board, err := boards.Create(ctx, services.NewBoardRequest{Name: "Test attempts"}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	made, err := nodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{{
		Title: "Sample script", Type: "system-script", Status: "draft", Script: "exit 0",
		Tests: []entities.CardTestDefinition{{ID: "sample", Name: "Sample"}},
	}}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	node := made[0]
	running := json.RawMessage(`{"state":"running"}`)
	passed := json.RawMessage(`{"state":"passed","output":3,"evaluation":{"state":"running"}}`)
	start := func(id string, quick bool, revision int64) error {
		now := time.Now()
		request := entities.CardTestCampaignStart{ID: id, Revision: revision, TestIDs: []string{"sample"},
			StartedAt: now, ExpiresAt: now.Add(time.Minute), Plan: json.RawMessage(`{"repetitions":1}`)}
		if quick {
			request.First = &entities.CardTestAttemptStart{ID: id, TestID: "sample", ExpiresAt: request.ExpiresAt, Evidence: running}
		}
		return store.StartCardTestCampaign(ctx, node.ID, request)
	}
	if err := start("first", true, node.Revision+1); !errors.Is(err, entities.ErrConflict) {
		t.Fatalf("starting from an obsolete revision: %v", err)
	}
	if err := start("first", true, node.Revision); err != nil {
		t.Fatal(err)
	}
	if err := start("second", false, node.Revision); !errors.Is(err, entities.ErrConflict) {
		t.Fatalf("starting a campaign while a single test runs: %v", err)
	}
	if err := store.FinishCardTestAttempt(ctx, node.ID, "first", passed); err != nil {
		t.Fatal(err)
	}
	if err := start("second", true, node.Revision); err != nil {
		t.Fatal(err)
	}
	if err := store.FinishCardTestAttempt(ctx, node.ID, "first", json.RawMessage(`{"state":"error"}`)); err != nil {
		t.Fatal(err)
	}
	checkState := func(raw json.RawMessage, err error, want string) {
		t.Helper()
		var evidence map[string]json.RawMessage
		if err != nil || json.Unmarshal(raw, &evidence) != nil || string(evidence["state"]) != `"`+want+`"` {
			t.Fatalf("expected %s, got %s (%v)", want, raw, err)
		}
	}
	evidence, err := store.ReadCardTestAttempt(ctx, node.ID, "first")
	checkState(evidence, err, "passed")
	evidence, err = store.ReadLatestCardTestAttempt(ctx, node.ID, "sample")
	checkState(evidence, err, "running")
	if err := store.FinishCardTestAttempt(ctx, node.ID, "second", passed); err != nil {
		t.Fatal(err)
	}
	if err := start("campaign", false, node.Revision); err != nil {
		t.Fatal(err)
	}
	if err := start("third", true, node.Revision); !errors.Is(err, entities.ErrConflict) {
		t.Fatalf("starting a single test during a campaign: %v", err)
	}
	attempt := entities.CardTestAttemptStart{ID: "trial", TestID: "sample", ExpiresAt: time.Now().Add(time.Minute), Evidence: running}
	if err := store.StartCampaignAttempt(ctx, node.ID, "campaign", attempt); err != nil {
		t.Fatal(err)
	}
	if err := store.FinishCardTestAttempt(ctx, node.ID, "trial", passed); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ReviewCardTestAttempt(ctx, node.ID, "sample", "trial", json.RawMessage(`{"verdict":"passed"}`)); err != nil {
		t.Fatal(err)
	}
	if err := store.FinishCardTestEvaluation(ctx, node.ID, "trial", json.RawMessage(`{"state":"failed","reason":"Evaluator saw an omission"}`)); err != nil {
		t.Fatal(err)
	}
	if err := store.FinishCardTestCampaign(ctx, node.ID, "campaign"); err != nil {
		t.Fatal(err)
	}
	found, err := store.ReadCardTestCampaign(ctx, node.ID, "campaign")
	if err != nil || found.Completed != 1 || found.ExpiresAt != nil || len(found.Attempts) != 1 {
		t.Fatalf("campaign evidence: %+v (%v)", found, err)
	}
	var summary struct {
		State, ManualVerdict, EvaluationState string
		Output                                any
	}
	if err := json.Unmarshal(found.Attempts[0], &summary); err != nil || summary.State != "passed" ||
		summary.ManualVerdict != "passed" || summary.EvaluationState != "failed" || summary.Output != nil {
		t.Fatalf("campaign summary: %s (%v)", found.Attempts[0], err)
	}
	history, err := store.ListCardTestCampaigns(ctx, node.ID, found.Cursor)
	if err != nil || len(history) != 2 || history[0].ID != "second" || history[1].ID != "first" {
		t.Fatalf("history: %+v (%v)", history, err)
	}
	held, err := store.FindFlowNode(ctx, node.ID)
	if err != nil || held.Revision != node.Revision || held.Status != entities.StatusDraft {
		t.Fatalf("test attempts mutated the card: %+v (%v)", held, err)
	}
	if _, err := store.PatchFlowNode(ctx, node.ID, entities.FlowNodePatch{Tests: new([]entities.CardTestDefinition{})}, &node.Revision, "owner"); err != nil {
		t.Fatal(err)
	}
	if raw, err := store.ReadLatestCardTestAttempt(ctx, node.ID, "sample"); err != nil || string(raw) != "null" {
		t.Fatalf("removed test kept its single-run evidence: %s (%v)", raw, err)
	}
	if raw, err := store.ReadCardTestAttempt(ctx, node.ID, "trial"); err != nil || !strings.Contains(string(raw), "Evaluator saw an omission") {
		t.Fatalf("removed test lost its campaign evidence: %s (%v)", raw, err)
	}
}

func TestCardTestCampaignMigrationKeepsV1Attempt(t *testing.T) {
	pool := testPoolAtVersion(t, 90)
	ctx := context.Background()
	const board = "11111111-1111-4111-8111-111111111111"
	const card = "22222222-2222-4222-8222-222222222222"
	if _, err := pool.Exec(ctx, `INSERT INTO board(id, name, slug) VALUES ($1, 'Example', 'example')`, board); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO flow_node(id, board_id, title, type, script_type, timeout_seconds, card_tests)
		VALUES ($1, $2, 'Script', 'system-script', 'system', 5, '[{"id":"fixture","name":"Fixture"}]')`, card, board); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO card_test_attempt(flow_node_id, test_id, attempt_id, evidence)
		VALUES ($1, 'fixture', 'legacy', '{"state":"passed","definition":{"id":"fixture","name":"Fixture"},
			"cardRevision":4,"startedAt":"2026-09-06T10:50:34Z","review":{"verdict":"passed"}}')`, card); err != nil {
		t.Fatal(err)
	}
	if _, err := Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	store := NewBoardStore(pool)
	raw, err := store.ReadLatestCardTestAttempt(ctx, card, "fixture")
	if err != nil || !strings.Contains(string(raw), "review") {
		t.Fatalf("V1 latest attempt: %s (%v)", raw, err)
	}
	history, err := store.ReadCardTestCampaign(ctx, card, "legacy")
	if err != nil || history.QuickTestID != "fixture" || history.Completed != 1 || len(history.Attempts) != 1 ||
		!strings.Contains(string(history.Attempts[0]), "manualVerdict") || !strings.Contains(string(history.Plan), "Fixture") {
		t.Fatalf("V1 attempt in history: %+v (%v)", history, err)
	}
}
