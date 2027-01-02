package runnerhttp

import (
	"kiao/worker/internal/hybridflow-runner/assembly"
	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	codexcli "kiao/worker/internal/hybridflow-runner/harnesses/codex"
	"kiao/worker/internal/hybridflow-runner/playback"
	pkgTurns "kiao/worker/internal/hybridflow-runner/turns"
	"testing"
	"time"
)

// A turn's bill becomes the report the boards file: the tokens carried over, the cost in
// micro-dollars, the id minted so a replay names its row.
func TestNewUsageReportCarriesTheBill(t *testing.T) {
	at := time.Date(2026, 10, 12, 10, 0, 0, 0, time.UTC)
	report := pkgBoards.NewUsageReport("run-1", "fixture-model", &harnessapi.TurnUsage{
		InputTokens: 100, OutputTokens: 50, CacheReadTokens: 10, CacheWriteTokens: 5,
		TotalCostUSD: 0.0234,
	}, at)
	if report == nil {
		t.Fatal("no report for a billed turn")
	}
	if report.ID == "" {
		t.Error("the report names no id")
	}
	if report.RunID != "run-1" || report.Model != "fixture-model" || !report.ReportedAt.Equal(at) {
		t.Errorf("report = %+v", report)
	}
	if report.InputTokens != 100 || report.OutputTokens != 50 ||
		report.CacheReadTokens != 10 || report.CacheWriteTokens != 5 {
		t.Errorf("tokens = %+v", report)
	}
	if report.CostUsdMicros == nil || *report.CostUsdMicros != 23400 {
		t.Errorf("cost = %v, want 23400", report.CostUsdMicros)
	}
}

// A turn whose harness priced nothing travels unpriced — unknown, never free — and a turn with
// no bill at all files nothing.
func TestNewUsageReportWithNoPriceOrNoBill(t *testing.T) {
	at := time.Now()
	report := pkgBoards.NewUsageReport("run-1", "", &harnessapi.TurnUsage{InputTokens: 100}, at)
	if report == nil {
		t.Fatal("no report for an unpriced turn")
	}
	if report.CostUsdMicros != nil {
		t.Errorf("cost = %v, want none", *report.CostUsdMicros)
	}
	if pkgBoards.NewUsageReport("run-1", "", nil, at) != nil {
		t.Error("a turn with no bill files a report")
	}
}

func usageJob() *pkgTurns.Turn {
	return &pkgTurns.Turn{
		HarnessName: harnessapi.HarnessCodex, Board: "major", FlowNodeID: "flow-node-1",
		RunID: "run-1", Model: "fixture-model",
		Usage:      &harnessapi.TurnUsage{InputTokens: 100, OutputTokens: 50, TotalCostUSD: 0.01},
		FinishedAt: time.Date(2026, 10, 12, 10, 0, 0, 0, time.UTC),
	}
}

func TestReportTurnUsageFilesEveryHarness(t *testing.T) {
	for _, harness := range []string{harnessapi.HarnessClaude, harnessapi.HarnessPi, harnessapi.HarnessCodex, harnessapi.HarnessVibe} {
		t.Run(harness, func(t *testing.T) {
			boards := newMemoryBoards(t, map[string]*pkgBoards.BoardContent{"major": spoolBoard()})
			runner := &playback.ChainRunner{Boards: boards}
			job := usageJob()
			job.HarnessName = harness
			job.Usage.CacheReadTokens, job.Usage.CacheWriteTokens, job.Usage.ReasoningTokens = 20, 10, 15
			if err := runner.ReportTurnUsage(job); err != nil {
				t.Fatal(err)
			}
			boards.mu.Lock()
			defer boards.mu.Unlock()
			if len(boards.usage) != 1 {
				t.Fatalf("%d bills filed, want one", len(boards.usage))
			}
			bill := boards.usage[0]
			if bill.RunID != "run-1" || bill.Model != "fixture-model" ||
				bill.InputTokens != 100 || bill.OutputTokens != 50 ||
				bill.CacheReadTokens != 20 || bill.CacheWriteTokens != 10 || bill.ReasoningTokens != 15 {
				t.Errorf("bill = %+v", bill)
			}
			if bill.CostUsdMicros == nil || *bill.CostUsdMicros != 10000 {
				t.Errorf("cost = %v, want 10000", bill.CostUsdMicros)
			}
			if bill.ReportedAt.IsZero() {
				t.Error("the bill has no stamp")
			}
		})
	}
}

func TestReportTurnUsageFilesCodexCacheAndReasoning(t *testing.T) {
	boards := newMemoryBoards(t, map[string]*pkgBoards.BoardContent{"major": spoolBoard()})
	runner := &playback.ChainRunner{Boards: boards}
	job := usageJob()
	job.HarnessName, job.Model = harnessapi.HarnessCodex, "gpt-6.1-sol@priority"
	job.Usage, _ = codexcli.ReadCodexUsage(map[string]any{
		"input_tokens": float64(2000), "cached_input_tokens": float64(1200),
		"cache_write_input_tokens": float64(300), "output_tokens": float64(500),
		"reasoning_output_tokens": float64(400),
	}, nil)
	if err := runner.ReportTurnUsage(job); err != nil {
		t.Fatal(err)
	}
	boards.mu.Lock()
	defer boards.mu.Unlock()
	if len(boards.usage) != 1 {
		t.Fatalf("%d bills filed, want one", len(boards.usage))
	}
	bill := boards.usage[0]
	if bill.Model != job.Model || bill.InputTokens != 2000 || bill.OutputTokens != 500 ||
		bill.CacheReadTokens != 1200 || bill.CacheWriteTokens != 300 || bill.ReasoningTokens != 400 || bill.CostUsdMicros != nil {
		t.Errorf("bill = %+v, want the Codex breakdown without a price", bill)
	}
}

func TestReportTurnUsageFilesNothingElse(t *testing.T) {
	cases := map[string]func(*pkgTurns.Turn){
		"no board":     func(job *pkgTurns.Turn) { job.Board = "" },
		"no flow node": func(job *pkgTurns.Turn) { job.FlowNodeID = "" },
		"no bill":      func(job *pkgTurns.Turn) { job.Usage = nil },
	}
	for name, change := range cases {
		t.Run(name, func(t *testing.T) {
			boards := newMemoryBoards(t, map[string]*pkgBoards.BoardContent{"major": spoolBoard()})
			runner := &playback.ChainRunner{Boards: boards}
			job := usageJob()
			change(job)
			if err := runner.ReportTurnUsage(job); err != nil {
				t.Fatal(err)
			}
			boards.mu.Lock()
			defer boards.mu.Unlock()
			if len(boards.usage) != 0 {
				t.Errorf("%d bills filed, want none", len(boards.usage))
			}
		})
	}
}

// No store, no filing — and no panic: a runner with no boards plays nothing, but it still
// settles turns.
func TestReportTurnUsageWithoutBoardsFilesNothing(t *testing.T) {
	runner := &playback.ChainRunner{}
	if err := runner.ReportTurnUsage(usageJob()); err != nil {
		t.Fatal(err)
	}
	if err := runner.ReportTurnUsage(nil); err != nil {
		t.Fatal(err)
	}
}

func TestSettlingAnInterruptedTaskReportsUsageOnceWithoutAPlayLoop(t *testing.T) {
	store, cfg := newTurnRegistry(t)
	hub := assembly.NewEngine(cfg, store)
	conversation := mustCreateConversation(t, store, "")
	boards := newMemoryBoards(t, map[string]*pkgBoards.BoardContent{"major": spoolBoard()})
	hub.ChainRunner = &playback.ChainRunner{Boards: boards}
	job := usageJob()
	job.ConversationID, job.TurnID, job.StartedAt = conversation.ID, "turn-1", time.Now()
	hub.FinishTurn(job, -1, true)
	hub.FinishTurn(job, -1, true)
	boards.mu.Lock()
	defer boards.mu.Unlock()
	if len(boards.usage) != 1 || boards.usage[0].InputTokens != 100 || boards.usage[0].OutputTokens != 50 {
		t.Fatalf("task usage = %+v, want the interrupted turn's bill once", boards.usage)
	}
}
