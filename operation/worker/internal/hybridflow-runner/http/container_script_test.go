package runnerhttp

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/terminals"
	toolconfig "kiao/worker/internal/toolbox/config"
	"kiao/worker/internal/toolbox/install"
)

const testScriptImage = "docker.io/library/alpine@sha256:fd791d74b68913cbb027c6546007b3f0d3bc45125f797758156952bc2d6daf40"
const testScriptBoard = `{"flowNodes":[{"id":"script","type":"system-script","containerProfile":"reports","timeoutSeconds":30,"script":"touch host-fallback"}]}`

func saveContainerProfile(t *testing.T, rt *runnerTest, p containerexec.Profile) {
	t.Helper()
	b, err := json.Marshal(map[string]any{"version": 1, "profiles": []containerexec.Profile{p}})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(rt.cfg.StatePath, containerexec.ProfileFile), b, 0600); err != nil {
		t.Fatal(err)
	}
}

func TestContainerScriptFailsClosed(t *testing.T) {
	for _, mode := range []string{"missing profile", "missing engine", "denied secret"} {
		t.Run(mode, func(t *testing.T) {
			rt := newRunnerTest(t, testScriptBoard)
			calls := 0
			e := &containerexec.Executor{Root: rt.root, StatePath: rt.cfg.StatePath, Workspace: func(context.Context, string, containerexec.ControlDirectory) (containerexec.Workspace, error) {
				calls++
				return containerexec.Workspace{}, errors.New("test engine unavailable")
			}}
			rt.cfg.Containers, rt.runner.Terminals.Containers = e, e
			if mode != "missing profile" {
				saveContainerProfile(t, rt, containerexec.Profile{ID: "reports", Image: testScriptImage})
			}
			if mode == "denied secret" {
				rt.editFlowNode("script", func(n *boards.FlowNode) { n.Environment = map[string]string{"V": "{{credential.GIT_SSH.test.secret}}"} })
			}
			rt.play("script")
			rt.waitIdle()
			logs := scriptRunLogs(t, rt)
			if len(logs) != 1 || logs[0].Result != "failed" || logs[0].ExitCode != nil {
				t.Fatalf("unexpected result %+v", logs)
			}
			if (calls == 1) != (mode == "missing engine") {
				t.Fatalf("unexpected engine probe count %d", calls)
			}
			if _, err := os.Stat(filepath.Join(rt.root, "host-fallback")); !errors.Is(err, os.ErrNotExist) {
				t.Fatal("payload reached the host")
			}
			s, err := rt.runner.Terminals.Get(logs[0].TerminalID)
			if err != nil {
				t.Fatal(err)
			}
			if err := s.OpenShell(80, 24); err == nil || !strings.Contains(err.Error(), "Log only") {
				t.Fatalf("continuation returned %v", err)
			}
		})
	}
}

func dockerScript(t *testing.T, p containerexec.Profile) *runnerTest {
	t.Helper()
	if os.Getenv("KIAO_TEST_CONTAINER_EXEC") != "1" {
		t.Skip("set KIAO_TEST_CONTAINER_EXEC=1 with the pinned images on a local Linux engine")
	}
	rt := newRunnerTest(t, testScriptBoard)
	svc, err := install.Start(&toolconfig.Config{Config: rt.cfg.Config}, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	vault, err := credentials.Open(rt.root, filepath.Join(t.TempDir(), "vault"), "")
	if err != nil {
		t.Fatal(err)
	}
	control := t.TempDir()
	if err := os.Chmod(control, 0700); err != nil {
		t.Fatal(err)
	}
	e := &containerexec.Executor{Root: rt.root, StatePath: rt.cfg.StatePath, PrivatePaths: []string{vault.Directory()},
		ControlPath: control,
		Workspace:   svc.ContainerWorkspace, Transports: map[string]containerexec.Transport{
			"http-status":                 containerexec.HTTPStatus{Store: vault},
			containerexec.GitSSHTransport: containerexec.GitSSH{Store: vault},
		}}
	rt.cfg.Containers, rt.runner.Terminals.Containers, rt.cfg.Credentials = e, e, vault
	if err := os.Chmod(rt.root, 0755); err != nil {
		t.Fatal(err)
	}
	for _, m := range p.Mounts {
		folder := m.Folder
		if m.Source != "" {
			folder = strings.TrimPrefix(m.Source, "/")
		}
		dir := filepath.Join(rt.root, folder)
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(dir, 0777); err != nil {
			t.Fatal(err)
		}
	}
	saveContainerProfile(t, rt, p)
	t.Cleanup(rt.runner.Terminals.Close)
	return rt
}

func assertContainerGone(t *testing.T, rt *runnerTest, idFile string) {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(rt.root, "out", idFile))
	if err != nil {
		t.Fatal(err)
	}
	id := strings.TrimSpace(string(b))
	if len(id) != 12 {
		t.Fatalf("invalid container ID %q", id)
	}
	if out, err := exec.Command("docker", "container", "inspect", id).CombinedOutput(); err == nil || !strings.Contains(string(out), "No such") {
		t.Fatalf("container %s cleanup: %s (%v)", id, out, err)
	}
	if entries, err := os.ReadDir(rt.cfg.Containers.ControlPath); err != nil || len(entries) != 0 {
		t.Fatalf("execution files after cleanup: %v %v", entries, err)
	}
}

func TestDockerAgentCommandInSubfolder(t *testing.T) {
	rt := dockerScript(t, containerexec.Profile{ID: "reports", Image: testScriptImage, Mounts: []containerexec.Mount{{Folder: "out", Access: "ro"}}})
	dir := filepath.Join(rt.root, "project")
	if err := os.MkdirAll(filepath.Join(dir, "out"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "out", "report"), []byte("nested report"), 0644); err != nil {
		t.Fatal(err)
	}
	engine := rt.cfg.Containers
	rev, err := engine.Revision("reports")
	if err != nil {
		t.Fatal(err)
	}
	var stdout bytes.Buffer
	child, err := engine.Start(t.Context(), containerexec.Request{
		ProfileID: "reports", Revision: rev, WorkingDir: dir,
		Command: []string{"/bin/cat", "/workspace/out/report"}, Stdout: &stdout,
	})
	if err != nil {
		t.Fatal(err)
	}
	if code, err := child.Wait(); code != 0 || err != nil || stdout.String() != "nested report" {
		t.Fatalf("nested command exit %d, output %q, error %v", code, stdout.String(), err)
	}
}

func TestProfileTerminalRejectsInvalidRequests(t *testing.T) {
	rt := newRunnerTest(t, "{}")
	store := rt.runner.Terminals
	t.Cleanup(store.Close)
	executor := &containerexec.Executor{Root: rt.root, StatePath: rt.cfg.StatePath,
		Workspace: func(context.Context, string, containerexec.ControlDirectory) (containerexec.Workspace, error) {
			return containerexec.Workspace{}, errors.New("test Docker engine is unavailable")
		}}
	rt.cfg.Containers, store.Containers = executor, executor
	entry, err := executor.SaveProfile(containerexec.Profile{ID: "reports", Image: testScriptImage}, nil)
	if err != nil {
		t.Fatal(err)
	}
	service := &Service{cfg: rt.cfg, hub: rt.hub, chainRunner: rt.runner}
	for _, tc := range []struct {
		profile, match, body string
		status               int
		message              string
	}{
		{"reports", "", `{}`, http.StatusPreconditionRequired, "profile revision"},
		{"reports", `"old"`, `{}`, http.StatusPreconditionFailed, "profile changed"},
		{"missing", strconv.Quote(entry.Revision), `{}`, http.StatusNotFound, "profile no longer exists"},
		{"reports", strconv.Quote(entry.Revision), `{"folder":"/unavailable"}`, http.StatusBadRequest, "existing DCMS folder"},
		{"reports", strconv.Quote(entry.Revision), `{"image":"other"}`, http.StatusBadRequest, "optional task folder"},
		{"reports", strconv.Quote(entry.Revision), `{}`, http.StatusUnprocessableEntity, "test Docker engine is unavailable"},
	} {
		req := jsonReq(http.MethodPost, containerProfilesURL+"/"+tc.profile+"/terminals", tc.body)
		req.Header.Set("If-Match", tc.match)
		reply := do(service, req)
		if reply.Code != tc.status || !strings.Contains(reply.Body.String(), tc.message) {
			t.Errorf("request %+v: got %d %s", tc, reply.Code, reply.Body.String())
		}
	}
	if sessions, err := store.List(); err != nil || len(sessions) != 0 {
		t.Fatalf("rejected requests left terminals: %+v (%v)", sessions, err)
	}
}

func TestDockerProfileTerminal(t *testing.T) {
	p := containerexec.Profile{ID: "reports", Image: testScriptImage, Mounts: []containerexec.Mount{
		{Source: "/project", Target: "/workspace/code", Access: "ro"},
		{Source: "/out", Target: "/workspace/out", Access: "rw"},
	}}
	rt := dockerScript(t, p)
	mustMkdir(t, rt.root, "project/src")
	mustWrite(t, filepath.Join(rt.root, "project/src/report"), "data")
	revision, err := rt.cfg.Containers.Revision(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	req := jsonReq(http.MethodPost, containerProfilesURL+"/reports/terminals", `{"folder":"/project/src"}`)
	req.Header.Set("If-Match", strconv.Quote(revision))
	reply := do(&Service{cfg: rt.cfg, hub: rt.hub, chainRunner: rt.runner}, req)
	var info terminals.Info
	if reply.Code != http.StatusCreated || json.Unmarshal(reply.Body.Bytes(), &info) != nil {
		t.Fatalf("create profile terminal: %d %s", reply.Code, reply.Body.String())
	}
	if info.Result != "shell" || info.ContainerProfile != p.ID || info.ProfileRevision != revision || info.RunID != "" {
		t.Fatalf("unexpected terminal metadata: %+v", info)
	}
	session, err := rt.runner.Terminals.Get(info.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := session.Input(`hostname > /workspace/out/shell; test "$PWD" = /workspace/code/src && test "$(cat report)" = data && test "$(id -u)" = 65534 && ! touch forbidden 2>/dev/null && echo checked > /workspace/out/proof; exit` + "\n"); err != nil {
		t.Fatal(err)
	}
	rt.waitFor("profile terminal exits", func() bool { out, _ := session.Read(0); return !out.Shell })
	if got := mustRead(t, filepath.Join(rt.root, "out/proof")); strings.TrimSpace(got) != "checked" {
		t.Fatalf("the shell did not apply the profile: %s", got)
	}
	assertContainerGone(t, rt, "shell")
}

func TestDockerScriptAndContinuation(t *testing.T) {
	p := containerexec.Profile{ID: "reports", Image: testScriptImage, Mounts: []containerexec.Mount{
		{Source: "/in", Target: "/workspace/reports", Access: "ro"},
		{Source: "/out", Target: "/workspace/out", Access: "rw"},
	}, InheritEnv: []string{"REPORT_SCOPE"}, ScriptEnv: []string{"VALUE"}}
	rt := dockerScript(t, p)
	t.Setenv("REPORT_SCOPE", "selected")
	t.Setenv("UNLISTED_TEST_VALUE", "host")
	if err := os.WriteFile(filepath.Join(rt.root, "in", "report"), []byte("ok"), 0644); err != nil {
		t.Fatal(err)
	}
	// An owner's grant also exercises redaction on the container playback path.
	if err := os.WriteFile(filepath.Join(rt.root, credentials.ProjectManifestFile), []byte(`{"version":1,"projectId":"82220f94-a18f-4544-8c16-cc98cf703041","credentials":[{"name":"VALUE","scope":"local","multiline":true}]}`), 0600); err != nil {
		t.Fatal(err)
	}
	const secret = "fixture 'line\nvalue"
	catalog := credentials.Catalog{Store: rt.cfg.Credentials}
	req, err := catalog.Find("PROJECT.VALUE")
	if err != nil {
		t.Fatal(err)
	}
	if err := catalog.Update(req, credentials.Patch{Secret: new(secret), AllowSystemScripts: new(true)}); err != nil {
		t.Fatal(err)
	}
	rt.editFlowNode("script", func(n *boards.FlowNode) {
		n.WorkingFolder = "/in"
		n.Environment = map[string]string{"VALUE": "{{credential.PROJECT.VALUE.secret}}"}
		n.Script = `set -eu
sh -ec '
	test "$(id -u):$(id -g)" = 65534:65534
	test "$PWD" = /workspace/reports
	test "$(cat ./report)" = ok
	if touch ./forbidden 2>/dev/null; then exit 9; fi
	test ! -e .kiao-config
	test ! -e /var/run/docker.sock
	test ! -e /run/kiao/channel.sock
	test -z "${UNLISTED_TEST_VALUE+x}"
	test "$REPORT_SCOPE" = selected
	test "$(ls /sys/class/net)" = lo
	grep -Eq "^CapEff:[[:space:]]*0+$" /proc/self/status
	hostname > /workspace/out/container
	printf "%s" "$VALUE"
'
setsid sh -ec 'echo ready > /workspace/out/descendant; exec sleep 60' </dev/null >/dev/null 2>&1 &
while [ ! -f /workspace/out/descendant ]; do sleep .01; done
printf 'done' >&2
exit 37`
	})
	rt.play("script")
	rt.waitIdle()
	logs := scriptRunLogs(t, rt)
	if len(logs) != 1 || logs[0].ExitCode == nil || *logs[0].ExitCode != 37 || logs[0].Stderr != "done" || logs[0].Stdout != strings.Repeat("*", len(secret)) {
		t.Fatalf("container result %+v", logs)
	}
	assertContainerGone(t, rt, "container")
	session, err := rt.runner.Terminals.Get(logs[0].TerminalID)
	if err != nil {
		t.Fatal(err)
	}
	if out, err := session.Read(0); err != nil || strings.Contains(string(out.Data), secret) {
		t.Fatal("unmasked terminal")
	}
	if err := session.OpenShell(80, 24); err != nil {
		t.Fatal(err)
	}
	if err := session.Input("hostname > /workspace/out/shell; test \"$PWD\" = /workspace/reports && test -f ./report && test -z \"$VALUE\" && test -z \"$UNLISTED_TEST_VALUE\" && test \"$(id -u)\" = 65534 && test \"$(ls /sys/class/net)\" = lo && ! touch ./forbidden 2>/dev/null && echo confined > /workspace/out/resumed; exit\n"); err != nil {
		t.Fatal(err)
	}
	rt.waitFor("profile shell exit", func() bool { o, _ := session.Read(0); return !o.Shell })
	if _, err := os.Stat(filepath.Join(rt.root, "out", "resumed")); err != nil {
		t.Fatal(err)
	}
	assertContainerGone(t, rt, "shell")
	p.Mounts[0].Access = "rw"
	saveContainerProfile(t, rt, p)
	// Reopening retained history must use the revision captured on the terminal.
	reopened := terminals.NewStore(rt.cfg.StatePath, rt.root)
	reopened.Containers = rt.cfg.Containers
	defer reopened.Close()
	history, err := reopened.Get(session.Info().ID)
	if err != nil {
		t.Fatal(err)
	}
	if out, err := history.Read(0); err != nil || !strings.Contains(out.LogOnly, "changed") {
		t.Fatal("missing transcript-only status")
	}
	if err := history.OpenShell(80, 24); err == nil || !strings.Contains(err.Error(), "changed") {
		t.Fatalf("continued with changed policy: %v", err)
	}
}

func TestDockerDelegationLifetime(t *testing.T) {
	if os.Getenv("KIAO_TEST_CONTAINER_EXEC") != "1" {
		t.Skip("requires Docker and the pinned Python image")
	}
	for _, mode := range []string{"exit", "stop", "deadline", "worker shutdown", "invalid mount"} {
		t.Run(mode, func(t *testing.T) {
			var hits atomic.Int32
			received := make(chan struct{}, 1)
			released := make(chan struct{}, 1)
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				hits.Add(1)
				if r.URL.Path != "/report" || r.Method != "GET" || r.Header.Get("Authorization") != "Bearer service-fixture" {
					t.Error("unexpected upstream request")
				}
				if mode == "stop" || mode == "deadline" || mode == "worker shutdown" {
					received <- struct{}{}
					<-r.Context().Done()
					released <- struct{}{}
					return
				}
				w.Header().Set("X-Echo", r.Header.Get("Authorization"))
				w.WriteHeader(202)
				fmt.Fprint(w, r.Header.Get("Authorization"))
			}))
			defer srv.Close()
			op := containerexec.Operation{Transport: "http-status", Destination: srv.URL, Resource: "/report", Method: "GET"}
			p := containerexec.Profile{ID: "reports", Image: "python@sha256:d09d15e60962ca365d1cd544a48773bac9d33f2fb1b00f2aa0deec78ade7dc31", Mounts: []containerexec.Mount{{Folder: "out", Access: "rw"}}, Channels: []containerexec.Grant{{Operation: op, Credential: credentials.Hybridflow}}}
			rt := dockerScript(t, p)
			if err := rt.cfg.Credentials.Put(credentials.Hybridflow, credentials.Values{URL: srv.URL, Secret: "service-fixture"}); err != nil {
				t.Fatal(err)
			}
			if mode == "invalid mount" {
				if err := os.Chmod(filepath.Join(rt.root, "out"), 0755); err != nil {
					t.Fatal(err)
				}
			}
			wire, _ := json.Marshal(op)
			rt.editFlowNode("script", func(n *boards.FlowNode) {
				if mode == "deadline" {
					n.TimeoutSeconds = 4
				}
				n.Script = `set -eu
hostname > out/container
python - <<'PYTHON'
import http.client, json, os, socket
op = ` + string(wire) + `
def request(data):
    c=http.client.HTTPConnection("localhost")
    c.sock=socket.socket(socket.AF_UNIX)
    c.sock.connect(os.environ["KIAO_CHANNEL_SOCKET"])
    c.request("POST","/delegate",json.dumps(data))
    r=c.getresponse()
    return r.status,r.read()
for k,v in [("destination","https://example.invalid"),("resource","/other"),("operation","POST")]:
    assert request({**op,k:v})[0] == 403
assert not any("service-fixture" in v for v in os.environ.values())
assert socket.socket().connect_ex(("192.0.2.1",443)) != 0
status,body=request(op)
assert status==200 and json.loads(body)=={"status":202}
print("delegated")
PYTHON`
			})
			rt.play("script")
			if mode == "stop" || mode == "deadline" || mode == "worker shutdown" {
				select {
				case <-received:
				case <-time.After(10 * time.Second):
					t.Fatalf("no delegated request, logs %+v", scriptRunLogs(t, rt))
				}
				if mode == "stop" {
					rt.stop()
				} else if mode == "worker shutdown" {
					rt.cfg.Containers.Close()
				}
				select {
				case <-released:
				case <-time.After(7 * time.Second):
					t.Fatal("service request survived execution")
				}
			}
			rt.waitIdle()
			logs := scriptRunLogs(t, rt)
			want := map[string]string{"exit": "exited", "stop": "cancelled", "worker shutdown": "cancelled", "deadline": "timed-out", "invalid mount": "failed"}[mode]
			if len(logs) != 1 || logs[0].Result != want || strings.Contains(logs[0].Stdout+logs[0].Stderr, "service-fixture") {
				t.Fatalf("unexpected logs %+v", logs)
			}
			if mode == "exit" && (logs[0].Stdout != "delegated\n" || logs[0].ExitCode == nil || *logs[0].ExitCode != 0) {
				t.Fatalf("delegate: %+v", logs)
			}
			if mode == "invalid mount" {
				if hits.Load() != 0 {
					t.Fatal("payload launched despite mount failure")
				}
				return
			}
			if hits.Load() != 1 {
				t.Fatalf("upstream received %d requests", hits.Load())
			}
			assertContainerGone(t, rt, "container")
		})
	}
}

func TestDockerScriptInterpreters(t *testing.T) {
	for _, tc := range []struct{ kind, image, source string }{
		{"python", "python@sha256:d09d15e60962ca365d1cd544a48773bac9d33f2fb1b00f2aa0deec78ade7dc31",
			`import os
print(os.getcwd(), os.environ["SCOPE"])`},
		{"nodejs", "node@sha256:0a7108bf6c7bf5de370ffb1a3ed6be93d405b43ff159f681a8d18c0e2bc2e402",
			`console.log(process.cwd(), process.env.SCOPE)`},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			rt := dockerScript(t, containerexec.Profile{ID: "reports", Image: tc.image, ScriptEnv: []string{"SCOPE"}})
			rt.editFlowNode("script", func(n *boards.FlowNode) {
				n.ScriptType, n.Script = tc.kind, tc.source
				n.Environment = map[string]string{"SCOPE": "profile"}
			})
			rt.play("script")
			rt.waitIdle()
			logs := scriptRunLogs(t, rt)
			if len(logs) != 1 || logs[0].Stdout != "/workspace profile\n" || logs[0].Error != "" {
				t.Fatalf("profile execution: %+v", logs)
			}
		})
	}
}
