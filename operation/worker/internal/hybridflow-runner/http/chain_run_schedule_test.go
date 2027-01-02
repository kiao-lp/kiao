package runnerhttp

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/playback"
)

func calendarRunner(t *testing.T, content string) *runnerTest {
	t.Helper()
	// Move the virtual clock past 2001 so run IDs have 13-digit timestamps.
	time.Sleep(2 * 365 * 24 * time.Hour)
	convs, cfg := newTurnRegistry(t)
	var board boards.BoardContent
	if err := json.Unmarshal([]byte(content), &board); err != nil {
		t.Fatal(err)
	}
	store := newMemoryBoards(t, map[string]*boards.BoardContent{"plan": &board})
	runner := playback.NewChainRunner(cfg, nil, convs, store, nil, nil)
	return &runnerTest{t: t, runner: runner, convs: convs, cfg: cfg, boards: store, handle: "plan"}
}

func (rt *runnerTest) nextOccurrence() {
	rt.t.Helper()
	synctest.Wait()
	run := rt.live()
	if run == nil || run.State != playback.ChainRunStateScheduled || run.RetryAt <= time.Now().UnixMilli() {
		rt.t.Fatalf("no upcoming occurrence: %+v", run)
	}
	time.Sleep(time.Until(time.UnixMilli(run.RetryAt)))
	synctest.Wait()
}

func TestSchedulerRearmsAfterAnOrphanedClaim(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		const orphan = "run-1000000000000-aaaa"
		rt := calendarRunner(t, `{"flowNodes":[
			{"id":"loop","type":"exclusive-gateway","onSuccess":{"flowNodes":["wait"]}},
			{"id":"wait","type":"scheduler","duration":"30m","status":"running","run":"`+orphan+`","onSuccess":{"flowNode":"loop"}}
		]}`)
		logs := playback.NewChainRunLogStore(rt.cfg.StatePath)
		logs.Create(orphan, "Before restart", rt.handle, "loop", "owner", time.Now().Add(-time.Hour))
		run, err := rt.runner.Play(access.Identity{}, rt.handle, "loop", "After restart")
		if err != nil {
			t.Fatal(err)
		}
		defer func() {
			_ = rt.runner.Stop(run.ID)
			// Let the last log write finish before TempDir cleanup.
			synctest.Wait()
		}()
		synctest.Wait()
		var completed int64
		for range 3 {
			wait := rt.board().FlowNode("wait")
			if wait.Run != run.ID || wait.Status != "running" || wait.Completion != completed {
				t.Fatalf("waiting Scheduler = %+v", wait)
			}
			next := rt.live()
			if next == nil || next.RetryAt != time.Now().Add(30*time.Minute).UnixMilli() {
				t.Fatalf("Scheduler did not start a fresh 30-minute wait: %+v", next)
			}
			rt.nextOccurrence()
			if wait = rt.board().FlowNode("wait"); wait.Completion <= completed {
				t.Fatalf("Scheduler did not complete again: %+v", wait)
			}
			completed = wait.Completion
		}
		log, err := os.ReadFile(filepath.Join(rt.cfg.StatePath, playback.ChainRunsDirName, run.ID, playback.ChainRunLogFileName))
		if err != nil || strings.Count(string(log), "Scheduler wait completed.") != 3 {
			t.Fatalf("run log did not record each completed wait: %s, %v", log, err)
		}
	})
}

func TestSchedulerLeavesAnotherWorkersClaimIntact(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		const foreign = "run-1000000000000-bbbb"
		rt := calendarRunner(t, `{"flowNodes":[
			{"id":"start","type":"start","onSuccess":{"flowNode":"wait"}},
			{"id":"wait","type":"scheduler","duration":"30m","status":"running","run":"`+foreign+`"}
		]}`)
		for _, root := range []string{"start", "wait"} {
			run, err := rt.runner.Play(access.Identity{}, rt.handle, root, "Attempt")
			if err != nil {
				t.Fatal(err)
			}
			defer rt.runner.Stop(run.ID)
			synctest.Wait()
			if wait := rt.board().FlowNode("wait"); wait.Run != foreign || wait.Status != "running" || rt.live() != nil {
				t.Fatalf("%s took the foreign claim: %+v", root, wait)
			}
		}
	})
}

func TestRecurringSchedulerFiresMultipleBranchesAndStops(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		const orphan = "run-1000000000000-aaaa"
		rt := calendarRunner(t, `{"flowNodes":[
			{"id":"input","type":"human","status":"done","output":{"n":1},"onSuccess":{"flowNode":"clock"}},
			{"id":"clock","type":"scheduler","at":"daily 09:00","onSuccess":{"flowNode":"work"}},
			{"id":"work","type":"scheduler","at":"1999-01-01T08:00","status":"running","run":"`+orphan+`","onSuccess":{"flowNode":"reminder"}},
			{"id":"reminder","type":"human","status":"done"}
		]}`)
		logs := playback.NewChainRunLogStore(rt.cfg.StatePath)
		logs.Create(orphan, "Before restart", rt.handle, "work", "owner", time.Now().Add(-time.Hour))
		rt.play("clock")
		synctest.Wait()
		parent := rt.live()
		if _, err := rt.runner.Play(access.Identity{}, rt.handle, "clock", "duplicate"); err == nil {
			t.Fatal("accepted a second play of the same scheduler")
		}
		var previous int64
		for i := 1; i <= 3; i++ {
			rt.nextOccurrence()
			board := rt.board()
			clock, work := board.FlowNode("clock"), board.FlowNode("work")
			if clock.Run != parent.ID || clock.Completion <= previous || work.Status != "done" ||
				string(work.Output) != `{"n":1}` || board.FlowNode("reminder").Status != "todo" {
				t.Fatalf("occurrence %d: %+v", i, board.FlowNodes)
			}
			previous = clock.Completion
			if rt.live().ID != parent.ID || len(rt.runner.Snapshots()) != i+1 || rt.last().RootFlowNodeID != "work" {
				t.Fatalf("runs: %+v", rt.runner.Snapshots())
			}
			rt.boards.apply(rt.handle, "reminder", "", func(b *boards.BoardContent) bool { return b.SetStatus("reminder", "done") })
		}
		rt.stop()
		synctest.Wait()
		time.Sleep(48 * time.Hour)
		if rt.live() != nil || rt.board().FlowNode("clock").Run != "" || rt.board().FlowNode("reminder").Status != "done" {
			t.Fatal("Stop did not release the schedule or fired another reminder")
		}
	})
}

func TestRecurringSchedulerRestoresOnlyActiveWaits(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		rt := calendarRunner(t, `{"flowNodes":[
			{"id":"start","type":"start","onSuccess":{"flowNode":"clock"}},
			{"id":"clock","type":"scheduler","at":"weekly Mon 09:00","onSuccess":{"flowNode":"review"}},
			{"id":"review","type":"hybrid","status":"done"}
		]}`)
		restart := func() {
			rt.runner.CloseBoards()
			time.Sleep(15 * 24 * time.Hour)
			rt.runner = playback.NewChainRunner(rt.cfg, nil, rt.convs, rt.boards, nil, nil)
			rt.runner.RecoverSchedules()
			synctest.Wait()
		}
		rt.play("start")
		synctest.Wait()
		id := rt.live().ID
		start := rt.board().FlowNode("start").Completion
		restart()
		if run := rt.live(); run == nil || run.ID != id || run.FlowNodeID != "clock" || run.RootFlowNodeID != "start" ||
			rt.board().FlowNode("start").Completion != start || rt.board().FlowNode("review").Status != "done" {
			t.Fatalf("unexpected restart: %+v", run)
		}
		rt.nextOccurrence()
		if rt.board().FlowNode("review").Status != "todo" {
			t.Fatal("missing reminder")
		}
		rt.stop()
		synctest.Wait()
		restart()
		if rt.live() != nil {
			t.Fatal("restored a stopped schedule")
		}
	})
}

func TestRecurringSchedulerSkipsBusySuccessorAndFollowsLiveLink(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		rt := calendarRunner(t, `{"flowNodes":[
			{"id":"clock","type":"scheduler","at":"monthly 31 15:10","onSuccess":{"flowNode":"old"}},
			{"id":"old","type":"scheduler","duration":"10s","run":"another","status":"running"},
			{"id":"new","type":"human","status":"done"}
		]}`)
		rt.play("clock")
		rt.nextOccurrence()
		if len(rt.runner.Snapshots()) != 1 || rt.board().FlowNode("old").Run != "another" {
			t.Fatal("took an occupied successor")
		}
		rt.boards.apply(rt.handle, "clock", "", func(b *boards.BoardContent) bool {
			b.FlowNode("clock").OnSuccess.FlowNode = "new"
			return true
		})
		rt.nextOccurrence()
		if rt.board().FlowNode("new").Status != "todo" {
			t.Fatal("did not follow the new link")
		}
		rt.boards.apply(rt.handle, "clock", "", func(b *boards.BoardContent) bool {
			b.FlowNode("clock").At = "daily 12:00"
			return b.SetStatus("new", "done")
		})
		rt.nextOccurrence()
		if rt.live() != nil || rt.board().FlowNode("new").Status != "done" {
			t.Fatal("the old activation fired after its rule changed")
		}
	})
}

func TestRecurringSchedulerDiscardsReplacedClaimAtStartup(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		rt := calendarRunner(t, `{"flowNodes":[
			{"id":"clock","type":"scheduler","at":"daily 09:00","onSuccess":{"flowNode":"review"}},
			{"id":"review","type":"human","status":"done"}
		]}`)
		rt.play("clock")
		synctest.Wait()
		rt.runner.CloseBoards()
		rt.boards.apply(rt.handle, "clock", "", func(b *boards.BoardContent) bool {
			b.FlowNode("clock").Run = "replacement"
			return true
		})
		for range 2 {
			rt.runner = playback.NewChainRunner(rt.cfg, nil, rt.convs, rt.boards, nil, nil)
			rt.runner.RecoverSchedules()
			synctest.Wait()
			if rt.live() != nil || rt.board().FlowNode("clock").Run != "replacement" || rt.board().FlowNode("review").Status != "done" {
				t.Fatal("restored or modified a schedule held by a different run")
			}
		}
		if len(rt.runner.Snapshots()) != 0 {
			t.Fatal("left a stale activation on disk")
		}
	})
}

type unavailableScheduleStore struct {
	boards.BoardStore
}

func (s unavailableScheduleStore) Board(string) (*boards.BoardContent, error) {
	return nil, errors.New("board offline")
}

func (s unavailableScheduleStore) Finish(string, string, string, boards.PlayResult) (*boards.BoardContent, error) {
	return nil, errors.New("board offline")
}

func TestRecurringSchedulerResumesAfterAnOfflineOccurrence(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		rt := calendarRunner(t, `{"flowNodes":[
			{"id":"clock","type":"scheduler","at":"daily 09:00","onSuccess":{"flowNode":"review"}},
			{"id":"review","type":"human","status":"done"}
		]}`)
		rt.play("clock")
		synctest.Wait()
		rt.runner.CloseBoards()
		rt.runner = playback.NewChainRunner(rt.cfg, nil, rt.convs, unavailableScheduleStore{rt.boards}, nil, nil)
		rt.runner.RecoverSchedules()
		rt.nextOccurrence()
		rt.runner.Boards = rt.boards
		if rt.live() == nil || rt.board().FlowNode("review").Status != "done" {
			t.Fatal("a missed occurrence ended the schedule or started its successor")
		}
		rt.nextOccurrence()
		if rt.board().FlowNode("review").Status != "todo" {
			t.Fatal("the next occurrence did not run")
		}
		rt.stop()
		synctest.Wait()
	})
}

func TestRecurringSchedulerRefusesAnUnsavedActivation(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		rt := calendarRunner(t, `{"flowNodes":[{"id":"clock","type":"scheduler","at":"daily 09:00"}]}`)
		if err := os.WriteFile(filepath.Join(rt.cfg.StatePath, "recurring-schedules"), nil, 0600); err != nil {
			t.Fatal(err)
		}
		rt.play("clock")
		synctest.Wait()
		if node := rt.board().FlowNode("clock"); rt.live() != nil || node.Run != "" || node.Status != "error" {
			t.Fatalf("failed to release unsaved schedule: %+v", node)
		}
	})
}

func TestRecurringSchedulerStopLeavesStartedWorkRunning(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		rt := calendarRunner(t, `{"flowNodes":[
			{"id":"clock","type":"scheduler","at":"daily 09:00","onSuccess":{"flowNode":"long"}},
			{"id":"long","type":"scheduler","duration":"48h","onSuccess":{"flowNode":"review"}},
			{"id":"review","type":"human","status":"done"}
		]}`)
		rt.play("clock")
		synctest.Wait()
		parent := rt.live().ID
		rt.nextOccurrence()
		branch := rt.last()
		time.Sleep(25 * time.Hour)
		synctest.Wait()
		if len(rt.runner.Snapshots()) != 2 || rt.board().FlowNode("long").Run != branch.ID {
			t.Fatal("the next day started an overlapping branch")
		}
		if err := rt.runner.Stop(parent); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if rt.live() == nil || rt.live().ID != branch.ID {
			t.Fatal("Stop also stopped work that had already started")
		}
		time.Sleep(48 * time.Hour)
		synctest.Wait()
		if rt.live() != nil || len(rt.runner.Snapshots()) != 2 || rt.board().FlowNode("review").Status != "todo" {
			t.Fatal("the original branch did not finish independently")
		}
	})
}
