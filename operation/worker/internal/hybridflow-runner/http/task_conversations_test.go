package runnerhttp

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/hybridflow-runner/boards"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	"kiao/worker/internal/hybridflow-runner/conversations"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/turns"
)

func TestBoardConversationCreatesATaskWithItsTitle(t *testing.T) {
	svc, cfg := newConversationTestServer(t)
	mustMkdir(t, cfg.DCMSRoot, "units/demo")
	var write atomic.Value
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/boards/design/flow-nodes" {
			t.Errorf("unexpected board write %s %s", r.Method, r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
			return
		}
		var body struct{ FlowNodes []boards.FlowNode }
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		write.Store(body.FlowNodes)
		w.WriteHeader(http.StatusCreated)
	}))
	defer upstream.Close()
	svc.hybridflowStore = boards.NewHybridflowStore(upstream.URL, "")
	created := mustCreateThroughHandlers(t, svc,
		`{"agentId":"claude-agent","board":"design","title":"Review navigation","folder":"units/demo"}`)
	nodes, _ := write.Load().([]boards.FlowNode)
	if created.Task == nil || created.Task.Board != "design" || len(nodes) != 1 {
		t.Fatalf("created task = %+v, board write = %+v", created.Task, nodes)
	}
	node := nodes[0]
	if node.ID != created.Task.FlowNodeID || node.Chat != created.ID ||
		node.Title != "Review navigation" || created.Title != node.Title ||
		node.Type != boards.FlowNodeTypeAI || node.Status != boards.FlowNodeStatusDraft ||
		node.Settings.Folder != "/units/demo" || node.Settings.Agent != "claude-agent" {
		t.Fatalf("unexpected linked task: %+v", node)
	}
	if len(svc.conversations.PendingTaskLinks()) != 0 || len(svc.conversations.List(false)) != 1 {
		t.Fatal("the conversation was not committed to the registry")
	}
}

func TestUnconfirmedBoardConversationDeletesItsTaskAfterRestart(t *testing.T) {
	svc, cfg := newConversationTestServer(t)
	var offline atomic.Bool
	offline.Store(true)
	var nodeID atomic.Value
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/boards/design/flow-nodes" {
			t.Errorf("unexpected board write %s %s", r.Method, r.URL.Path)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		switch r.Method {
		case http.MethodPost:
			var body struct{ FlowNodes []boards.FlowNode }
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.FlowNodes) != 1 {
				t.Errorf("unexpected task creation %v: %v", body, err)
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			nodeID.Store(body.FlowNodes[0].ID)
			w.WriteHeader(http.StatusServiceUnavailable)
		case http.MethodDelete:
			var body struct{ FlowNodes []string }
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.FlowNodes) != 1 || nodeID.Load() != body.FlowNodes[0] {
				t.Errorf("unexpected task rollback %v: %v", body, err)
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			if offline.Load() {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			nodeID.Store("")
			w.WriteHeader(http.StatusNoContent)
		default:
			t.Errorf("unexpected board write %s %s", r.Method, r.URL.Path)
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	}))
	defer upstream.Close()
	svc.hybridflowStore = boards.NewHybridflowStore(upstream.URL, "")
	res := do(svc, jsonReq(http.MethodPost, "/hybridflow-runner/conversations", `{"agentId":"claude-agent","board":"design"}`))
	if res.Code != http.StatusServiceUnavailable || nodeID.Load() == nil || len(svc.conversations.List(true)) != 0 {
		t.Fatalf("unconfirmed creation = %d %s", res.Code, res.Body)
	}

	reopened, err := conversations.NewConversationStore(filepath.Join(cfg.StatePath, conversations.ConversationsDirName))
	if err != nil {
		t.Fatal(err)
	}
	offline.Store(false)
	restarted := &Service{conversations: reopened, hybridflowStore: svc.hybridflowStore}
	restarted.recoverTaskConversationCreations()
	restarted.taskLinksMu.Lock()
	defer restarted.taskLinksMu.Unlock()
	if len(reopened.PendingTaskLinks()) != 0 || len(reopened.List(true)) != 0 || nodeID.Load() != "" {
		t.Fatal("unfinished board conversation or task survived rollback")
	}
}

func TestUnconfirmedTaskConversationIsPrivateAndRolledBackAfterRestart(t *testing.T) {
	checkPendingLinkRecovery(t, `{"agentId":"claude-agent","task":{"board":"desk","flowNodeId":"review"}}`, "/boards/desk/flow-nodes/review")
}

func TestUnconfirmedDirectBoardConversationIsRolledBackAfterRestart(t *testing.T) {
	checkPendingLinkRecovery(t, `{"agentId":"claude-agent","linkToBoard":"desk"}`, "/boards/desk")
}

func checkPendingLinkRecovery(t *testing.T, request, path string) {
	t.Helper()
	svc, cfg := newConversationTestServer(t)
	var offline atomic.Bool
	offline.Store(true)
	var linked atomic.Value
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet:
			_, _ = w.Write([]byte(`{"flowNodes":[{"id":"review","type":"human"}]}`))
		case http.MethodPatch:
			if r.URL.Path != path {
				t.Errorf("unexpected link destination %s", r.URL.Path)
			}
			var edit struct{ Conversation struct{ ID string } }
			if err := json.NewDecoder(r.Body).Decode(&edit); err != nil {
				t.Error(err)
			}
			linked.Store(edit.Conversation.ID)
			w.WriteHeader(http.StatusServiceUnavailable)
		case http.MethodDelete:
			if offline.Load() {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			if r.URL.Path != "/task-conversations/"+linked.Load().(string) {
				t.Errorf("unexpected rollback path %s", r.URL.Path)
			}
			linked.Store("")
			w.WriteHeader(http.StatusNoContent)
		}
	}))
	defer upstream.Close()
	svc.hybridflowStore = boards.NewHybridflowStore(upstream.URL, "")
	res := do(svc, jsonReq(http.MethodPost, "/hybridflow-runner/conversations", request))
	if res.Code != http.StatusServiceUnavailable || linked.Load() == nil {
		t.Fatalf("unconfirmed link = %d %s", res.Code, res.Body)
	}
	if len(svc.conversations.List(true)) != 0 {
		t.Fatal("unconfirmed conversation was visible in the registry")
	}
	if _, err := svc.conversations.Get(linked.Load().(string)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("unconfirmed conversation was readable: %v", err)
	}

	reopened, err := conversations.NewConversationStore(filepath.Join(cfg.StatePath, conversations.ConversationsDirName))
	if err != nil {
		t.Fatal(err)
	}
	offline.Store(false)
	restarted := &Service{conversations: reopened, hybridflowStore: svc.hybridflowStore}
	restarted.recoverTaskConversationCreations()
	restarted.taskLinksMu.Lock()
	defer restarted.taskLinksMu.Unlock()
	if len(reopened.PendingTaskLinks()) != 0 || len(reopened.List(true)) != 0 || linked.Load() != "" {
		t.Fatal("unfinished creation survived rollback")
	}
}

func TestPendingForkFollowsTheCommittedBoardLinkAfterRestart(t *testing.T) {
	for _, tc := range []struct {
		name   string
		linked bool
	}{{"linked", true}, {"unlinked", false}} {
		t.Run(tc.name, func(t *testing.T) {
			svc, cfg := newConversationTestServer(t)
			source := mustCreateThroughHandlers(t, svc, `{"agentId":"claude-agent"}`)
			var offline atomic.Bool
			offline.Store(true)
			var forkID atomic.Value
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.Method {
				case http.MethodPatch:
					var body struct {
						Conversation struct {
							Action, ID, SourceID string
							Primary              bool
						}
					}
					if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
						t.Error(err)
					}
					edit := body.Conversation
					if r.URL.Path != "/boards/design/flow-nodes/review" || edit.Action != "fork" || edit.SourceID != source.ID || !edit.Primary {
						t.Errorf("unexpected fork link: %s %+v", r.URL.Path, edit)
					}
					forkID.Store(edit.ID)
					w.WriteHeader(http.StatusServiceUnavailable)
				case http.MethodGet:
					if id, _ := forkID.Load().(string); r.URL.Path != "/task-conversations/"+id {
						t.Errorf("unexpected lookup %s", r.URL.Path)
					}
					if offline.Load() {
						w.WriteHeader(http.StatusServiceUnavailable)
					} else if tc.linked {
						_, _ = w.Write([]byte(`[{"board":"design","flowNodeId":"review"}]`))
					} else {
						_, _ = w.Write([]byte(`[]`))
					}
				default:
					t.Errorf("unexpected board mutation %s", r.Method)
				}
			}))
			defer upstream.Close()
			svc.hybridflowStore = boards.NewHybridflowStore(upstream.URL, "")
			res := do(svc, jsonReq(http.MethodPost, "/hybridflow-runner/conversations/"+source.ID+"/fork",
				`{"task":{"board":"design","flowNodeId":"review","primary":true}}`))
			if res.Code != http.StatusServiceUnavailable || len(svc.conversations.List(true)) != 1 || len(svc.conversations.PendingTaskLinks()) != 1 {
				t.Fatalf("unconfirmed fork = %d %s", res.Code, res.Body)
			}
			reopened, err := conversations.NewConversationStore(filepath.Join(cfg.StatePath, conversations.ConversationsDirName))
			if err != nil {
				t.Fatal(err)
			}
			offline.Store(false)
			restarted := &Service{conversations: reopened, hybridflowStore: svc.hybridflowStore}
			restarted.recoverTaskConversationCreations()
			restarted.taskLinksMu.Lock()
			defer restarted.taskLinksMu.Unlock()
			fork, err := reopened.Get(forkID.Load().(string))
			if len(reopened.PendingTaskLinks()) != 0 {
				t.Fatal("fork is still pending after recovery")
			}
			if tc.linked {
				if err != nil || fork.ForkedFrom != source.ID || fork.Task == nil || fork.Task.FlowNodeID != "review" {
					t.Fatalf("linked fork = %+v, %v", fork, err)
				}
			} else if !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("recovered fork = %+v, %v", fork, err)
			}
		})
	}
}

func TestManualTaskConversationGivesTheAgentItsTaskReference(t *testing.T) {
	store, cfg := newTurnRegistry(t)
	server := newSocketTestServerWith(t, cfg, store)
	harness := &stubHarness{}
	server.hub.Harnesses.Set(harnessapi.HarnessClaude, harness)
	task := &boards.TaskReference{Board: "design-board", FlowNodeID: "review-node"}
	chat, err := store.Create(conversations.ConversationMeta{Task: task, Harness: harnessapi.HarnessClaude})
	if err != nil {
		t.Fatal(err)
	}
	job, refusal := server.hub.StartTurnFor(nil, access.Identity{User: "tester"}, turns.TurnRequest{
		ConversationID: chat.ID, Prompt: "Review the task", PermissionMode: runnerconfig.PermissionModeBypass,
	})
	if refusal != nil {
		t.Fatal(refusal)
	}
	driver := harness.waitForDriver(t)
	driver.text("done")
	driver.finish(0)
	<-job.Settled
	prompt := mustMessages(t, store, chat.ID)[0]
	if !strings.Contains(prompt.SystemPrompt, task.Instructions()) || prompt.RunID != "" ||
		strings.Contains(prompt.SystemPrompt, boards.TaskStatusInstructions) {
		t.Fatalf("manual turn did not receive its task reference independently of playback: %+v", prompt)
	}
}

func TestDirectBoardConversationHasNoTask(t *testing.T) {
	svc, cfg := newConversationTestServer(t)
	mustMkdir(t, cfg.DCMSRoot, "units/demo")
	var linked atomic.Value
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPatch || r.URL.Path != "/boards/design" {
			t.Errorf("unexpected board write %s %s", r.Method, r.URL.Path)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		var body struct{ Conversation struct{ Action, ID string } }
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Conversation.Action != "add" {
			t.Errorf("unexpected conversation edit %+v: %v", body, err)
		}
		linked.Store(body.Conversation.ID)
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()
	svc.hybridflowStore = boards.NewHybridflowStore(upstream.URL, "")
	created := mustCreateThroughHandlers(t, svc,
		`{"agentId":"claude-agent","linkToBoard":"design","title":"Review","folder":"units/demo","permissionMode":"manual"}`)
	if created.Board != "design" || created.Task != nil || created.ID != linked.Load() ||
		created.Folder != "units/demo" || created.Title != "Review" || created.PermissionMode != "manual" {
		t.Fatalf("unexpected conversation %+v", created)
	}
	if len(svc.conversations.PendingTaskLinks()) != 0 || len(svc.conversations.List(false)) != 1 {
		t.Fatal("the board conversation was not committed")
	}
	for _, other := range []string{`"board":"other"`, `"task":{"board":"other","flowNodeId":"card"}`} {
		res := do(svc, jsonReq(http.MethodPost, "/hybridflow-runner/conversations",
			`{"agentId":"claude-agent","linkToBoard":"design",`+other+`}`))
		if res.Code != http.StatusBadRequest {
			t.Fatalf("conflicting destinations = %d %s", res.Code, res.Body)
		}
	}
}
