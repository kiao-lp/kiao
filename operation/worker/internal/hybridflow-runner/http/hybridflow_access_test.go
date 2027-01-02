package runnerhttp

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"kiao/worker/internal/core/access"
	coreconfig "kiao/worker/internal/core/config"
	"kiao/worker/internal/core/equipment"
	"kiao/worker/internal/hybridflow-runner/boards"
	turntrace "kiao/worker/internal/hybridflow-runner/conversations/trace"
	"kiao/worker/internal/hybridflow-runner/playback"
	turnevents "kiao/worker/internal/hybridflow-runner/turns/events"
)

const storeFixtureToken = "hybridflow-service-fixture-secret"

type hybridflowMCPFixture []equipment.MCPServer

func (s hybridflowMCPFixture) MCPBindings() ([]equipment.MCPServer, []equipment.MCPDiagnostic) {
	return []equipment.MCPServer(s), nil
}

func (s hybridflowMCPFixture) HarnessOffered(string) bool { return true }

// The handshake fixture exits if a transport check still runs a startup diagnostic.
const hybridflowHandshake = `if [ "$KIAO_MCP_DIAGNOSTIC" = 1 ]; then exit 1; fi
while IFS= read -r line; do
  case "$line" in
    *'"method":"initialize"'*) echo '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2024-11-05"}}';;
    *'"method":"tools/list"'*) echo '{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"board_list"}]}}';;
  esac
done`

func wireHybridflowAccessTest(t *testing.T, rt *runnerTest, reply http.HandlerFunc, handshake string) chan string {
	t.Helper()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.RequestURI() != "/changes?limit=1" || r.Header.Get("Authorization") != "Bearer "+storeFixtureToken ||
			r.Header.Get("X-Kiao-Actor") != "tester" {
			t.Error("store read did not use the small change page and the worker's service credentials and actor")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		reply(w, r)
	}))
	t.Cleanup(upstream.Close)
	rt.cfg.HybridflowURL, rt.cfg.HybridflowToken = upstream.URL, storeFixtureToken

	svc := &Service{cfg: rt.cfg, hybridflowStore: boards.ConfiguredStore(rt.cfg)}
	auth := access.NewAuthenticator(&coreconfig.Config{AuthMode: "prod"})
	auth.AcceptTurnTokens(rt.hub.TurnTokens)
	tokens := make(chan string, 8)
	worker := httptest.NewServer(auth.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := access.IdentityFromRequest(r)
		if r.URL.Path != "/hybridflow-runner/changes" || id.Source != "TURN_TOKEN" || !strings.HasSuffix(id.Turn, "-hybridflow-store") {
			t.Error("worker read was not authenticated by the temporary verification token")
			w.WriteHeader(http.StatusForbidden)
			return
		}
		tokens <- strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		svc.HandleGetChanges(w, r)
	})))
	t.Cleanup(worker.Close)
	rt.cfg.Port = worker.URL[strings.LastIndexByte(worker.URL, ':')+1:]
	rt.hub.Registry = hybridflowMCPFixture{
		{Name: "kiao-hybridflow", Type: equipment.MCPStdio, Command: "/bin/sh", Args: []string{"-c", handshake},
			Env: map[string]string{"WORKER_URL": worker.URL, "KIAO_MCP_ACCESS_TOKEN": equipment.MCPTokenPlaceholder}},
		{Name: "optional", Type: equipment.MCPStdio, Command: filepath.Join(t.TempDir(), "missing")},
	}
	return tokens
}

func TestCardHybridflowRequirement(t *testing.T) {
	for _, tc := range []struct {
		name, requirement, refusal, reason string
		responses                          []int
		badTransport, invalidStore, replay bool
	}{
		{name: "optional with an offline store"},
		{name: "required", requirement: "true", responses: []int{200}},
		{name: "http retry", requirement: "true", responses: []int{503, 200}},
		{name: "deadline retry", requirement: "true", responses: []int{0, 200}},
		{name: "persistent", requirement: "true", responses: []int{503, 503}, refusal: turnevents.ErrCodeHybridflowStoreUnavailable, reason: "HTTP 503. Attempts: 2", replay: true},
		{name: "access denied", requirement: "true", responses: []int{401}, refusal: turnevents.ErrCodeHybridflowStoreUnavailable, reason: "Access was refused (HTTP 401)"},
		{name: "access forbidden", requirement: "true", responses: []int{403}, refusal: turnevents.ErrCodeHybridflowStoreUnavailable, reason: "Access was refused (HTTP 403)"},
		{name: "invalid store URL", requirement: "true", invalidStore: true, refusal: turnevents.ErrCodeHybridflowStoreUnavailable, reason: "store URL is invalid"},
		{name: "invalid setting", requirement: "yes", refusal: turnevents.ErrCodeHybridflowMCPUnavailable, reason: "settings.extra.requireHybridflow"},
		{name: "transport failed", requirement: "true", badTransport: true, refusal: turnevents.ErrCodeHybridflowMCPUnavailable, reason: "(initialize)"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			board := `{"flowNodes":[{"id":"first","title":"Verify","type":"ai","settings":{
				"agent":"claude","model":"opus","effort":"high","permission":"bypassPermissions","folder":"/"%s}}]}`
			var extra string
			if tc.requirement != "" {
				extra = fmt.Sprintf(`,"extra":{"requireHybridflow":%q}`, tc.requirement)
			}
			rt := newRunnerTest(t, fmt.Sprintf(board, extra))
			defer rt.hub.Shutdown()
			var calls atomic.Int32
			var recovered atomic.Bool
			handshake := hybridflowHandshake
			if tc.badTransport {
				handshake = `echo "$KIAO_MCP_ACCESS_TOKEN" >&2; exit 2`
			}
			tokens := wireHybridflowAccessTest(t, rt, func(w http.ResponseWriter, r *http.Request) {
				call := int(calls.Add(1))
				if rt.invoked() != "" {
					t.Error("model turn started before the store check finished")
				}
				if recovered.Load() && call == len(tc.responses)+1 {
					fmt.Fprint(w, `{"changes":[],"cursor":0,"more":false}`)
					return
				}
				if call > len(tc.responses) {
					t.Error("unexpected store read")
					w.WriteHeader(http.StatusInternalServerError)
					return
				}
				switch status := tc.responses[call-1]; status {
				case 0:
					<-r.Context().Done()
				case http.StatusOK:
					fmt.Fprint(w, `{"changes":[],"cursor":0,"more":false}`)
				default:
					http.Error(w, "untrusted response "+storeFixtureToken, status)
				}
			}, handshake)
			if tc.invalidStore {
				rt.cfg.HybridflowURL = "invalid-url-containing-" + storeFixtureToken
			}

			rt.play("first")
			rt.waitIdle()
			if got := int(calls.Load()); got != len(tc.responses) || got != len(tokens) {
				t.Fatalf("store received %d authenticated reads, want %d", got, len(tc.responses))
			}
			run := rt.last()
			log, err := os.ReadFile(filepath.Join(rt.cfg.StatePath, playback.ChainRunsDirName, run.ID, playback.ChainRunLogFileName))
			if err != nil {
				t.Fatal(err)
			}
			if strings.Contains(string(log), storeFixtureToken) || strings.Contains(string(log), "kiao-turn.") {
				t.Fatal("chain run log contains a credential")
			}
			for len(tokens) > 0 {
				if _, live := rt.hub.TurnTokens.Lookup(<-tokens); live {
					t.Fatal("verification token remains valid after preparation")
				}
			}
			card := rt.board().FlowNode("first")
			if tc.refusal == "" {
				if card.Status != boards.FlowNodeStatusDone || len(rt.prompts()) != 1 {
					t.Fatalf("card was not played: %q, %s", card.Status, run.Ending)
				}
				return
			}
			if rt.invoked() != "" || card.Status != boards.FlowNodeStatusInterrupted || card.Run != "" {
				t.Fatalf("refused card still held or not retryable: %q, %s", card.Status, run.Ending)
			}
			if !strings.Contains(string(log), `"refusalCode":"`+tc.refusal+`"`) || !strings.Contains(run.Ending, tc.reason) {
				t.Fatalf("wrong refusal for %s: %s", tc.name, run.Ending)
			}
			if tc.replay {
				recovered.Store(true)
				rt.play("first")
				rt.waitIdle()
				if got := rt.board().FlowNode("first"); got.Status != boards.FlowNodeStatusDone || len(rt.prompts()) != 1 {
					t.Fatalf("replay after recovery did not complete the card: %q, %s", got.Status, rt.last().Ending)
				}
			}
		})
	}
}

func TestFourCardsPrepareWithAnUnavailableOptionalMCP(t *testing.T) {
	var cards []string
	for i := range 4 {
		cards = append(cards, fmt.Sprintf(`{"id":"task-%d","title":"Verify","type":"ai","settings":{
			"agent":"claude","model":"opus","effort":"high","permission":"bypassPermissions","folder":"/",
			"extra":{"requireHybridflow":"true"}}}`, i))
	}
	rt := newRunnerTest(t, `{"flowNodes":[`+strings.Join(cards, ",")+`]}`)
	defer rt.hub.Shutdown()
	var calls atomic.Int32
	ready := make(chan struct{})
	tokens := wireHybridflowAccessTest(t, rt, func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 4 {
			close(ready)
		}
		select {
		case <-ready:
			fmt.Fprint(w, `{"changes":[],"cursor":0,"more":false}`)
		case <-r.Context().Done():
		}
	}, hybridflowHandshake)
	for i := range cards {
		rt.play(fmt.Sprintf("task-%d", i))
	}
	rt.waitIdle()
	if calls.Load() != 4 || len(tokens) != 4 || rt.hub.TurnTokens.Count() != 0 {
		t.Fatal("four simultaneous preparations did not each check and revoke a credential")
	}
	board := rt.board()
	for i := range cards {
		card := board.FlowNode(fmt.Sprintf("task-%d", i))
		if card.Status != boards.FlowNodeStatusDone {
			t.Fatalf("%s = %q, want done", card.ID, card.Status)
		}
		job := rt.hub.GetJob(card.Chat)
		trace, err := os.ReadFile(filepath.Join(rt.convs.ConvDir(card.Chat), turntrace.TurnsDirName, job.TurnID+turntrace.TraceFileExt))
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(trace), `"mcpServers":[{"name":"kiao-hybridflow"`) ||
			!strings.Contains(string(trace), `"mcpDiagnostics":[{"server":"optional","available":false,"stage":"launch"`) ||
			strings.Contains(string(trace), "kiao-turn.") || strings.Contains(string(trace), storeFixtureToken) {
			t.Fatal("turn trace did not retain Hybridflow, report the optional MCP failure and mask the credentials")
		}
	}
}
