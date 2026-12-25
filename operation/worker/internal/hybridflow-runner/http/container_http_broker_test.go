package runnerhttp

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/httpbroker"
	"kiao/worker/internal/hybridflow-runner/boards"
	api "kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/harnesses/claude"
	"kiao/worker/internal/hybridflow-runner/harnesses/codex"
	"kiao/worker/internal/hybridflow-runner/harnesses/muse"
	"kiao/worker/internal/hybridflow-runner/harnesses/pi"
	"kiao/worker/internal/hybridflow-runner/harnesses/vibe"
	"kiao/worker/internal/hybridflow-runner/playback"
	"kiao/worker/internal/hybridflow-runner/turns"
	"kiao/worker/internal/hybridflow-runner/turns/events"
)

func TestProfiledDriversRefuseIncompleteExecution(t *testing.T) {
	for name, driver := range map[string]api.HarnessDriver{
		"codex": &codex.CodexDriver{}, "claude": &claude.ClaudeDriver{}, "pi": &pi.PiDriver{},
		"muse": &muse.MuseDriver{}, "vibe": vibe.New(nil).Driver(),
	} {
		t.Run(name, func(t *testing.T) {
			for _, run := range []api.HarnessRun{{ContainerRevision: "pinned"}, {ContainerProfile: "removed"}, {Container: &containerexec.AgentResources{Harness: name}}} {
				err := driver.Spawn(run)
				if err == nil || !(strings.Contains(err.Error(), "isolated harness driver") || strings.Contains(err.Error(), "incomplete container")) {
					t.Fatal("partially specified turn reached the host driver")
				}
			}
		})
	}
}

func TestDockerHTTPBrokerCallers(t *testing.T) {
	image := os.Getenv("KIAO_TEST_BROKER_IMAGE")
	if image == "" {
		t.Skip("set KIAO_TEST_BROKER_IMAGE to the local broker fixture image ID")
	}
	t.Setenv("KIAO_FIXTURE_HOST_ONLY", "host-marker")
	const secret = "docker-private-basic-witness"
	const projected = `{"key":"ABC-1","status":"Terminé","summary":"Export CSV"}`
	var received atomic.Int32
	service := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, pass, ok := r.BasicAuth()
		if !ok || user != "reader" || pass != secret || r.Method != "GET" || r.URL.RequestURI() != "/rest/api/3/issue/ABC-1?fields=summary%2Cstatus" {
			t.Error("unexpected provider request")
			w.WriteHeader(403)
			return
		}
		received.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Set-Cookie", secret)
		fmt.Fprintf(w, `{"key":"ABC-1","fields":{"summary":"Export CSV","status":{"name":"Terminé"},"private":"%s"}}`, secret)
	}))
	defer service.Close()
	profile := containerexec.Profile{ID: "script-jira-lecture", Image: image, Mounts: []containerexec.Mount{{Source: "/out", Target: "/workspace/out", Access: "rw"}}, TurnTimeoutSeconds: 35}
	rt := dockerScript(t, profile)
	executor, store := rt.cfg.Containers, rt.cfg.Credentials
	reg, err := httpbroker.OpenRegistry(store.Location())
	if err != nil {
		t.Fatal(err)
	}
	var audit bytes.Buffer
	executor.HTTPBroker = &httpbroker.Broker{Registry: reg, Store: store, Transport: service.Client().Transport, Log: slog.New(slog.NewJSONHandler(&audit, nil))}
	if err = os.Chmod(rt.root, 0755); err != nil {
		t.Fatal(err)
	}
	repo := filepath.Join(t.TempDir(), "package")
	fixture := filepath.Join("..", "..", "core", "httpbroker", "testdata")
	out, err := exec.Command("sh", filepath.Join(fixture, "repository.sh"), "managed-jira", repo).CombinedOutput()
	if err != nil {
		t.Fatal(err)
	}
	rec, err := reg.Import(repo, strings.TrimSpace(string(out)))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = reg.Approve(rec.Revision); err != nil {
		t.Fatal(err)
	}
	conn := httpbroker.Connection{BaseURL: service.URL, Type: "atlassian-jira", AuthScheme: "jiraBasic", Mode: "basic", User: "reader", Secret: secret}
	raw, _ := json.Marshal(conn)
	if err = httpbroker.ConfigureConnection(store, "jira-lecture-recette", bytes.NewReader(raw)); err != nil {
		t.Fatal(err)
	}
	profile.HTTPGrants = []httpbroker.Grant{{Approval: rec.Revision, OperationID: "jira.issue.get", Resource: map[string]any{"type": "issue", "key": "ABC-1"}, Connection: "jira-lecture-recette"}}
	client, err := os.ReadFile(filepath.Join(repo, "scripts", "client.py"))
	if err != nil {
		t.Fatal(err)
	}
	workspace := filepath.Join(rt.root, "out")
	if err = os.WriteFile(filepath.Join(workspace, "client.py"), client, 0644); err != nil {
		t.Fatal(err)
	}
	probe := `set -eu
test -S "$KIAO_CHANNEL_SOCKET"
test -z "${KIAO_FIXTURE_HOST_ONLY:-}"
test -z "${KIAO_CREDENTIALS_PATH:-}"
test ! -S /var/run/docker.sock
test "$(id -u)" -ne 0
test -z "$(tail -n +2 /proc/net/route)"
test ! -w /usr
if [ "$1" = script ]; then
  curl --disable --silent --show-error --fail-with-body --unix-socket "$KIAO_CHANNEL_SOCKET" --json '{"integration":"jira","operation":"jira.issue.get","resource":{"type":"issue","key":"ABC-1"},"parameters":{}}' http://localhost/delegate/http > "proof-$1"
else
  python3 ./client.py issue get ABC-1 > "proof-$1"
fi
cat "proof-$1"
`
	if err = os.WriteFile(filepath.Join(workspace, "probe"), []byte(probe), 0644); err != nil {
		t.Fatal(err)
	}
	check := func(t *testing.T, name string, before int32) {
		t.Helper()
		b, err := os.ReadFile(filepath.Join(workspace, "proof-"+name))
		if err != nil || string(b) != projected || received.Load() != before+1 {
			t.Fatalf("expected one projected call from %s; received %d: %v", name, received.Load()-before, err)
		}
		if strings.Contains(audit.String(), secret) {
			t.Fatal("secret in broker audit")
		}
		entries, err := os.ReadDir(executor.ControlPath)
		if err != nil || len(entries) != 0 {
			t.Fatal("execution control directory survived")
		}
	}
	saveContainerProfile(t, rt, profile)
	rt.editFlowNode("script", func(n *boards.FlowNode) {
		n.WorkingFolder, n.ContainerProfile = "/out", profile.ID
		n.Script = "/bin/sh ./probe script"
	})
	rt.play("script")
	rt.waitIdle()
	logs := scriptRunLogs(t, rt)
	if len(logs) != 1 || logs[0].ExitCode == nil || *logs[0].ExitCode != 0 || strings.TrimSpace(logs[0].Stdout) != projected || strings.Contains(logs[0].Stderr, secret) {
		t.Fatalf("System Script failed: %+v", logs)
	}
	check(t, "script", 0)

	inference := containerexec.Grant{Operation: containerexec.Operation{Transport: containerexec.ResponsesTransport, Destination: "https://api.openai.com", Resource: "/v1/responses", Method: "POST"}, Credential: containerexec.ResponsesCredential}
	executor.Transports[containerexec.ResponsesTransport] = &fixtureResponses{command: "/bin/sh ./probe codex", shellOnly: true}
	for _, harness := range []string{"codex", "claude", "muse", "pi"} {
		t.Run(harness, func(t *testing.T) {
			profile.ID = "agent-jira-lecture"
			profile.AgentHarnesses = []string{"claude", "muse", "pi"}
			profile.Channels = nil
			if harness == "codex" {
				profile.Channels = []containerexec.Grant{inference}
			}
			saveContainerProfile(t, rt, profile)
			model, effort := "local", "low"
			if harness == "pi" {
				model, effort = "test/local", "off"
			}
			card := boards.FlowNode{ID: "review", Type: "ai", ContainerProfile: profile.ID, Settings: boards.FlowNodeSettings{Folder: "/out", Permission: "bypassPermissions", Effort: effort}}
			chain := &playback.ChainRun{Id: "broker-test", Handle: "review", Owner: access.AnonymousIdentity}
			id, err := rt.runner.ConversationFor(chain, card, playback.PlayAgent{Harness: harness, Model: model}, harness)
			if err != nil {
				t.Fatal(err)
			}
			cleanAgentVolume(t, harness, id)
			before := received.Load()
			viewer := events.NewClient(codexTestConnection{}, "owner")
			t.Cleanup(func() { rt.hub.Subscriptions.UnsubscribeAll(viewer); viewer.Close() })
			rt.hub.HandlePrompt(viewer, access.AnonymousIdentity, turns.Command{ConversationID: id, Prompt: "Read the ticket through the profile."})
			job := rt.hub.GetJob(id)
			if job == nil {
				t.Fatal("turn refused")
			}
			select {
			case <-job.Settled:
			case <-time.After(time.Minute):
				rt.hub.StopProcess(id, "test")
				t.Fatal("turn timeout")
			}
			meta, err := rt.convs.Get(id)
			records, _ := rt.convs.Messages(id)
			encoded, _ := json.Marshal(records)
			if bytes.Contains(encoded, []byte(secret)) {
				t.Fatal("secret in transcript")
			}
			if err != nil || meta.LastExitCode == nil || *meta.LastExitCode != 0 {
				t.Fatalf("%s turn failed: %s", harness, job.LastFailure())
			}
			check(t, harness, before)
		})
	}
}
