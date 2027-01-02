package postgres

import (
	"context"
	"errors"
	"maps"
	"slices"
	"testing"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
)

func TestSystemScriptSettingsAndManualClaims(t *testing.T) {
	boards, nodes, store, _ := wire(t)
	ctx := context.Background()
	board, err := boards.Create(ctx, services.NewBoardRequest{Name: "Scripts"}, "alex")
	if err != nil {
		t.Fatal(err)
	}
	ids := uuidIDs{store: store}
	id, review, other := ids.NewID(), ids.NewID(), ids.NewID()
	routes := []entities.Route{{Condition: "0", FlowNode: review}, {Condition: "7", FlowNode: review}}
	source := "printf 'first\\n'\nexit 7\n"
	environment := map[string]string{"TOKEN": "{{credential.PI_KEY.example.secret}}", "SCOPE": "{{workflow.scope}}"}
	if _, err := nodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{
		{ID: id, Type: "system-script", Script: source, Environment: environment, Nexts: []string{review}, Routes: routes},
		{ID: review, Title: "Review"}, {ID: other, Title: "Done"},
	}, "alex"); err != nil {
		t.Fatal(err)
	}

	assertSettings := func(wantType entities.FlowNodeType, wantSource string, wantTimeout int, wantRoutes []entities.Route, wantEnvironment map[string]string) {
		t.Helper()
		got, err := nodes.Find(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		if got.Type != wantType || got.Script != wantSource || got.TimeoutSeconds != wantTimeout ||
			!slices.Equal(got.Routes, wantRoutes) || !maps.Equal(got.Environment, wantEnvironment) {
			t.Fatalf("persisted node type %s, source %q, timeout %d, routes %v, environment %v", got.Type, got.Script, got.TimeoutSeconds, got.Routes, got.Environment)
		}
	}
	assertSettings(entities.FlowNodeSystemScript, source, 300, routes, environment)
	invalidNexts := []string{review, other}
	if _, err := store.PatchFlowNode(ctx, id, entities.FlowNodePatch{Nexts: &invalidNexts}, nil, "alex"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("the database accepted two successors: %v", err)
	}
	timeout := 19
	if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{TimeoutSeconds: &timeout}, nil, "alex"); err != nil {
		t.Fatal(err)
	}
	duplicate := []entities.Route{{Condition: "7", FlowNode: review}, {Condition: "07", FlowNode: review}}
	for _, patch := range []entities.FlowNodePatch{{Routes: &duplicate}, {TimeoutSeconds: new(0)},
		{Environment: map[string]string{"BAD=NAME": "value"}}, {Environment: map[string]string{"TOKEN": "\x00"}},
	} {
		if _, err := nodes.Patch(ctx, id, patch, nil, "alex"); !errors.Is(err, entities.ErrInvalid) {
			t.Fatalf("invalid patch accepted: %v", err)
		}
	}
	assertSettings(entities.FlowNodeSystemScript, source, timeout, routes, environment)
	if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{Environment: map[string]string{}}, nil, "alex"); err != nil {
		t.Fatal(err)
	}
	assertSettings(entities.FlowNodeSystemScript, source, timeout, routes, nil)
	if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{Environment: environment}, nil, "alex"); err != nil {
		t.Fatal(err)
	}

	if _, err := nodes.StartPlay(ctx, id, "first-run", "alex", true); err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.StartPlay(ctx, id, "duplicate-run", "alex"); !errors.Is(err, entities.ErrFlowNodeHeld) {
		t.Fatalf("second claim while held: %v", err)
	}
	for _, status := range []entities.FlowNodeStatus{entities.StatusError, entities.StatusInterrupted} {
		if _, err := nodes.EndPlay(ctx, id, "first-run", "alex", entities.PlayResult{Status: status}); err != nil {
			t.Fatal(err)
		}
		if _, err := nodes.StartPlay(ctx, id, "arrival", "alex", true); !errors.Is(err, entities.ErrInvalid) {
			t.Fatalf("arrival could claim a script at %s: %v", status, err)
		}
		if _, err := nodes.StartPlay(ctx, id, "first-run", "alex"); err != nil {
			t.Fatalf("explicit replay at %s: %v", status, err)
		}
	}
	if _, err := nodes.EndPlay(ctx, id, "first-run", "alex", entities.PlayResult{Status: entities.StatusDone}); err != nil {
		t.Fatal(err)
	}
	choose := entities.FlowNodeExclusiveGateway
	if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{Type: &choose}, nil, "alex"); err != nil {
		t.Fatal(err)
	}
	assertSettings(choose, "", 0, nil, nil)
}

func TestContainerProfileClaimsAndEdits(t *testing.T) {
	boards, nodes, _, _ := wire(t)
	ctx := t.Context()
	board, err := boards.Create(ctx, services.NewBoardRequest{Name: "Profile claims"}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	created, err := nodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{{Type: "system-script", Script: "exit 0", ContainerProfile: "read", WorkingFolder: "/build"}}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	id := created[0].ID
	if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{ContainerProfile: new("reports"), WorkingFolder: new(" /build/src ")}, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.StartPlay(ctx, id, "legacy", "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("legacy runner could claim a profiled script: %v", err)
	}
	if _, err := nodes.Claim(ctx, id, "old", "owner", entities.ClaimOptions{ContainerProfiles: true}); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("a runner without working folder support could claim the script: %v", err)
	}
	got, err := nodes.Claim(ctx, id, "current", "owner", entities.ClaimOptions{ContainerProfiles: true, ScriptWorkingFolder: true})
	if err != nil || got.ContainerProfile != "reports" || got.WorkingFolder != "/build/src" {
		t.Fatalf("profile at claim: %v %v", got, err)
	}
	if _, err := nodes.EndPlay(ctx, id, "current", "owner", entities.PlayResult{Status: entities.StatusDone}); err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{ContainerProfile: new(""), WorkingFolder: new("")}, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	if _, err := nodes.StartPlay(ctx, id, "host", "owner"); err != nil {
		t.Fatalf("host mode: %v", err)
	}
}

func TestCodexProfileRequiresAgentCapableClaim(t *testing.T) {
	boards, nodes, _, _ := wire(t)
	ctx := t.Context()
	board, err := boards.Create(ctx, services.NewBoardRequest{Name: "Codex profiles"}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	created, err := nodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{{Type: "ai", Title: "Review", Body: "Review the work", Settings: aiSettings(), ContainerProfile: "review"}}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	id := created[0].ID
	if _, err := nodes.Claim(ctx, id, "old", "owner", entities.ClaimOptions{ContainerProfiles: true}); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("script-only claim: %v", err)
	}
	got, err := nodes.Claim(ctx, id, "coder", "owner", entities.ClaimOptions{ContainerProfiles: true, ContainerAgents: true})
	if err != nil || got.ContainerProfile != "review" {
		t.Fatalf("Codex claim: %v %v", got, err)
	}
}

func TestScriptTypeClaim(t *testing.T) {
	boards, nodes, _, _ := wire(t)
	ctx := t.Context()
	board, err := boards.Create(ctx, services.NewBoardRequest{Name: "Interpreters"}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	created, err := nodes.Create(ctx, board.ID, []services.NewFlowNodeRequest{
		{Type: "system-script", ScriptType: "python", Script: "print(42)"},
		{Type: "system-script", Script: "echo legacy"},
	}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	id := created[0].ID
	got, err := nodes.Find(ctx, id)
	if err != nil || got.ScriptType != "python" {
		t.Fatalf("stored type: %v %v", got, err)
	}
	if _, err := nodes.StartPlay(ctx, id, "legacy", "owner"); !errors.Is(err, entities.ErrInvalid) {
		t.Fatalf("legacy runner could claim python: %v", err)
	}
	if _, err := nodes.Patch(ctx, id, entities.FlowNodePatch{ScriptType: new("nodejs")}, nil, "owner"); err != nil {
		t.Fatal(err)
	}
	got, err = nodes.Claim(ctx, id, "current", "owner", entities.ClaimOptions{ScriptTypes: true})
	if err != nil || got.ScriptType != "nodejs" || got.Script != "print(42)" {
		t.Fatalf("claimed type and source: %v %v", got, err)
	}
	got, err = nodes.StartPlay(ctx, created[1].ID, "legacy", "owner")
	if err != nil || got.ScriptType != "system" {
		t.Fatalf("legacy default: %v %v", got, err)
	}
}

func TestScriptTypeMigrationKeepsLegacyShellScripts(t *testing.T) {
	pool := testPoolAtVersion(t, 70)
	ctx := t.Context()
	const boardID = "10000000-0000-4000-8000-000000000001"
	const nodeID = "20000000-0000-4000-8000-000000000001"
	if _, err := pool.Exec(ctx, `INSERT INTO board(id, name, slug) VALUES ($1, 'Checks', 'checks')`, boardID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO flow_node(id, board_id, title, type, status, revision,
        script, timeout_seconds, container_profile, working_folder, script_environment)
        VALUES ($1, $2, 'Check', 'system-script', 'ready', 9, 'echo "$REPORT"', 25, 'reports', '/build', '{"REPORT":"summary"}')`, nodeID, boardID); err != nil {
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
	if node.ScriptType != "system" || node.Script != `echo "$REPORT"` || node.TimeoutSeconds != 25 ||
		node.ContainerProfile != "reports" || node.WorkingFolder != "/build" || node.Environment["REPORT"] != "summary" ||
		node.Status != "ready" || node.Revision != 9 {
		t.Fatalf("migrated script = %+v", node)
	}
}
