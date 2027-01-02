package runnerhttp

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/playback"
)

func TestWorkerReadyPlaysEnabledEventsOncePerStartup(t *testing.T) {
	rt := newRunnerTest(t, `{
		"board":{"boardFolder":"/boot"},
		"flowNodes":[
			{"id":"first","type":"kiao-ready","enabled":true,"onSuccess":{"flowNode":"check"}},
			{"id":"check","type":"human"},
			{"id":"second","type":"kiao-ready","enabled":true,"status":"done"},
			{"id":"off","type":"kiao-ready"},
			{"id":"archived","type":"kiao-ready","enabled":true,"archived":true},
			{"id":"changed","type":"start"},
			{"id":"busy","type":"kiao-ready","enabled":true,"run":"other","status":"running"}
		]}`)
	var searches atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		q := req.URL.Query()
		if req.URL.Path != "/search" || q.Get("kind") != "card" || q.Get("type") != "kiao-ready" || q.Has("archived") ||
			req.Header.Get("Authorization") != "Bearer fixture" {
			t.Errorf("unexpected search %s", req.URL)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		searches.Add(1)
		switch q.Get("offset") {
		case "0":
			fmt.Fprint(w, `{"hits":[
				{"id":"first","board":"major","enabled":true},
				{"id":"off","board":"major"},
				{"id":"missing","board":"gone","enabled":true}
			],"nextOffset":3}`)
		case "3":
			fmt.Fprint(w, `{"hits":[
				{"id":"first","board":"major","enabled":true},
				{"id":"off","board":"major","enabled":true},
				{"id":"archived","board":"major","enabled":true},
				{"id":"changed","board":"major","enabled":true},
				{"id":"busy","board":"major","enabled":true},
				{"id":"second","board":"major","enabled":true}
			]}`)
		default:
			t.Errorf("unexpected offset %s", req.URL)
		}
	}))
	defer server.Close()

	for boot := 1; boot <= 2; boot++ {
		svc := &Service{chainRunner: rt.runner, hybridflowStore: boards.NewHybridflowStore(server.URL, "fixture")}
		svc.WorkerReady(t.Context())
		svc.WorkerReady(t.Context())
		rt.waitFor("both enabled chains to finish", func() bool {
			return len(rt.runner.Snapshots()) >= 2 && len(rt.liveRuns()) == 0
		})
		b := rt.board()
		if len(rt.runner.Snapshots()) != 2 || searches.Load() != int32(2*boot) ||
			b.FlowNode("first").Status != "done" || b.FlowNode("second").Status != "done" ||
			b.FlowNode("check").Status != "todo" || b.FlowNode("busy").Run != "other" ||
			b.FlowNode("changed").Completion != 0 || b.FlowNode("off").Completion != 0 {
			t.Fatalf("boot %d: %+v, runs: %+v", boot, b.FlowNodes, rt.runner.Snapshots())
		}
		if _, err := os.Stat(filepath.Join(rt.root, "boot")); err != nil {
			t.Fatalf("board folder: %v", err)
		}
		if _, err := rt.runner.Play(access.Identity{}, rt.handle, "off", ""); err == nil {
			t.Fatal("disabled event accepted Play")
		}
		rt.runner.CloseBoards()
		rt.runner = playback.NewChainRunner(rt.cfg, rt.hub, rt.convs, rt.boards, nil, nil)
	}
}

func startupStore(serve func() (int, string)) *boards.HybridflowStore {
	store := boards.NewHybridflowStore("http://store.test", "")
	store.Client.Transport = roundTripFunc(func(*http.Request) (*http.Response, error) {
		status, body := serve()
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	return store
}

func TestKiaoReadyWaitsForStoreAndStopsDiscoveringAfterSuccess(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		rt := calendarRunner(t, `{"flowNodes":[{"id":"boot","type":"kiao-ready","enabled":true}]}`)
		var calls atomic.Int32
		source := startupStore(func() (int, string) {
			calls.Add(1)
			if calls.Load() == 1 {
				return http.StatusServiceUnavailable, "offline"
			}
			return http.StatusOK, `{"hits":[{"id":"boot","board":"plan","enabled":true}]}`
		})
		go rt.runner.PlayKiaoReady(t.Context(), source)
		synctest.Wait()
		if calls.Load() != 1 || rt.last() != nil {
			t.Fatal("started before the store was ready")
		}
		time.Sleep(10 * time.Minute)
		synctest.Wait()
		if calls.Load() != 2 || len(rt.runner.Snapshots()) != 1 || rt.board().FlowNode("boot").Status != "done" {
			t.Fatalf("discovery calls: %d, runs: %+v", calls.Load(), rt.runner.Snapshots())
		}
	})
}

func TestKiaoReadyAbandonsDiscoveryAtShutdown(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		var calls atomic.Int32
		r := new(playback.ChainRunner)
		go r.PlayKiaoReady(ctx, startupStore(func() (int, string) {
			calls.Add(1)
			return http.StatusServiceUnavailable, "offline"
		}))
		synctest.Wait()
		cancel()
		time.Sleep(time.Minute)
		synctest.Wait()
		if calls.Load() != 1 {
			t.Fatalf("discovery calls: %d", calls.Load())
		}
	})
}

func TestKiaoReadySkipsUnconfiguredStoreAndStopsOnRefusal(t *testing.T) {
	new(Service).WorkerReady(t.Context())
	var calls atomic.Int32
	store := startupStore(func() (int, string) {
		calls.Add(1)
		return http.StatusForbidden, "refused"
	})
	if _, err := store.KiaoReadyEvents(t.Context()); err == nil || calls.Load() != 1 {
		t.Fatalf("discovery calls: %d, error: %v", calls.Load(), err)
	}
}

func TestKiaoReadyUsesTheLocalRunner(t *testing.T) {
	for _, id := range []string{"lab", "other", ""} {
		t.Run("runner="+id, func(t *testing.T) {
			rt := newRunnerTest(t, `{"flowNodes":[
                {"id":"local","type":"kiao-ready","enabled":true,"settings":{"runner":"lab"}},
                {"id":"all","type":"kiao-ready","enabled":true}
            ]}`)
			rt.cfg.AdoptRunnerID(id)
			source := startupStore(func() (int, string) {
				return http.StatusOK, `{"hits":[{"id":"local","board":"major","enabled":true},{"id":"all","board":"major","enabled":true}]}`
			})
			rt.runner.PlayKiaoReady(t.Context(), source)
			rt.waitFor("startup runs to finish", func() bool { return len(rt.liveRuns()) == 0 })
			expected := 1
			if id == "lab" {
				expected = 2
			}
			b := rt.board()
			if len(rt.runner.Snapshots()) != expected || (b.FlowNode("local").Status == "done") != (id == "lab") || b.FlowNode("all").Status != "done" {
				t.Fatalf("runner %q, runs = %+v, events = %+v", id, rt.runner.Snapshots(), b.FlowNodes)
			}
			if id != "lab" {
				if _, err := rt.runner.Play(access.Identity{}, rt.handle, "local", ""); err == nil {
					t.Fatal("manual Play bypassed runner selection")
				}
			}
		})
	}
}
