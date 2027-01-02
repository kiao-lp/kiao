package runnerhttp

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"

	"kiao/worker/internal/core/credentials"
	boards "kiao/worker/internal/hybridflow-runner/boards"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
	"kiao/worker/internal/hybridflow-runner/terminals"
)

func TestSystemScriptRoutesTheExitCodeAndKeepsLogs(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"start","type":"start","onSuccess":{"flowNode":"script"}},
		{"id":"script","type":"system-script","timeoutSeconds":5,
		 "script":"pwd\nid -u\nprintf 'review needed\\n' >&2\nexit 7\n",
		 "onSuccess":{"flowNodes":["review"]},
		 "routes":[{"condition":"7","flowNode":"review"}]},
		{"id":"publish","title":"Publish"},{"id":"review","title":"Review"}
	]}`)
	rt.play("start")
	rt.waitIdle()
	board := rt.board()
	if script := board.FlowNode("script"); script.Status != boards.FlowNodeStatusDone || string(script.Output) != `{"exitCode":7}` {
		t.Fatalf("script status = %s, output = %s", script.Status, script.Output)
	}
	if board.FlowNode("review").Status != boards.FlowNodeStatusTodo || board.FlowNode("publish").Status != "" {
		t.Fatal("exit 7 must activate the review successor")
	}
	logs := scriptRunLogs(t, rt)
	if len(logs) != 1 || logs[0].ExitCode == nil || *logs[0].ExitCode != 7 || logs[0].Result != "exited" ||
		logs[0].Stdout != fmt.Sprintf("%s\n%d\n", rt.root, os.Geteuid()) || logs[0].Stderr != "review needed\n" {
		t.Fatalf("script logs: %+v", logs)
	}
}

func TestCreateRootTerminal(t *testing.T) {
	rt := newRunnerTest(t, "{}")
	store := rt.runner.Terminals
	t.Cleanup(store.Close)
	service := &Service{cfg: rt.cfg, hub: rt.hub, chainRunner: rt.runner}
	reply := do(service, httptest.NewRequest(http.MethodPost, "/hybridflow-runner/terminals", nil))
	var info terminals.Info
	if reply.Code != http.StatusCreated || json.Unmarshal(reply.Body.Bytes(), &info) != nil {
		t.Fatalf("create terminal returned HTTP %d: %s", reply.Code, reply.Body.String())
	}
	if info.Result != "shell" || info.FlowNodeID != "" || info.BoardID != "" || info.RunID != "" {
		t.Fatalf("unexpected root terminal metadata: %+v", info)
	}
	session, err := store.Get(info.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := session.Input("pwd > shell-folder; exit\n"); err != nil {
		t.Fatal(err)
	}
	rt.waitFor("root shell working directory", func() bool {
		data, _ := os.ReadFile(filepath.Join(rt.root, "shell-folder"))
		return strings.TrimSpace(string(data)) == rt.root
	})
}

func TestSystemScriptTerminalControlsForegroundJobs(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[{"id":"script","type":"system-script","timeoutSeconds":5,"script":"exit 7"}]}`)
	rt.play("script")
	rt.waitIdle()
	store := rt.runner.Terminals
	t.Cleanup(store.Close)
	logs := scriptRunLogs(t, rt)
	if len(logs) != 1 {
		t.Fatalf("got %d script logs", len(logs))
	}
	session, err := store.Get(logs[0].TerminalID)
	if err != nil {
		t.Fatal(err)
	}
	if err := session.OpenShell(80, 24); err != nil {
		t.Fatal(err)
	}
	if err := store.Delete(logs[0].TerminalID); !errors.Is(err, terminals.ErrBusy) {
		t.Fatalf("deleting an open shell returned %v", err)
	}
	if err := session.Resize(87, 31); err != nil {
		t.Fatal(err)
	}
	if err := session.Input("stty size > tty-size; sh -c 'echo $$ > foreground-pid; exec sleep 60'\n"); err != nil {
		t.Fatal(err)
	}
	var pid int
	rt.waitFor("the foreground job", func() bool {
		data, _ := os.ReadFile(filepath.Join(rt.root, "foreground-pid"))
		pid, _ = strconv.Atoi(strings.TrimSpace(string(data)))
		return pid > 0
	})
	if err := session.Input("\x03"); err != nil {
		t.Fatal(err)
	}
	rt.waitFor("Ctrl-C to stop the foreground job", func() bool {
		return errors.Is(syscall.Kill(pid, 0), syscall.ESRCH)
	})
	if err := session.Input("echo resumed > shell-result; exit\n"); err != nil {
		t.Fatal(err)
	}
	rt.waitFor("shell exit", func() bool {
		output, err := session.Read(0)
		return err == nil && !output.Shell
	})
	for name, want := range map[string]string{"tty-size": "31 87\n", "shell-result": "resumed\n"} {
		if data, err := os.ReadFile(filepath.Join(rt.root, name)); err != nil || string(data) != want {
			t.Fatalf("%s = %q, %v", name, data, err)
		}
	}
	if code := session.Info().ExitCode; code == nil || *code != 7 {
		t.Fatal("the shell changed the script exit code")
	}
}

func TestSystemScriptResolvesEnvironmentAndMasksCredentials(t *testing.T) {
	t.Setenv("SCRIPT_SCOPE", "inherited")
	rt := newRunnerTest(t, `{
		"board":{"id":"major","values":{"project":"report","url":"https://example.com","literal":"{{credential.PI_KEY.example.secret}}"}},
		"workflows":[{"id":"workflow","values":{"stage":"review"}}],
		"flowNodes":[{"id":"script","type":"system-script","timeoutSeconds":5,"workflow":"workflow",
			"environment":{
				"SCRIPT_SCOPE":"{{board.project}}/{{workflow.stage}}",
				"SCRIPT_AUTH":"owner={{ credential.PROJECT.REPORT_TOKEN.secret }}",
				"SCRIPT_URL":"{{board.url}}",
				"SCRIPT_LITERAL":"{{board.literal}}",
				"GOMEMLIMIT":"only-for-the-script"
			}},
			{"id":"text","type":"value","valueType":"json-schema","value":{"type":"string"}}]}`)
	vault, err := credentials.Open(rt.root, filepath.Join(t.TempDir(), "vault"), "")
	if err != nil {
		t.Fatal(err)
	}
	rt.cfg.Credentials = vault
	if err := os.WriteFile(filepath.Join(rt.root, credentials.ProjectManifestFile), []byte(`{
		"version":1,"projectId":"82220f94-a18f-4544-8c16-cc98cf703041",
		"credentials":[{"name":"REPORT_TOKEN","scope":"local","multiline":true}]
	}`), 0600); err != nil {
		t.Fatal(err)
	}
	catalog := &credentials.Catalog{Store: vault}
	req, err := catalog.Find("PROJECT.REPORT_TOKEN")
	if err != nil {
		t.Fatal(err)
	}
	secret := "fixture $(touch unexpected) {{board.project}}\nsecond line"
	if err := catalog.Update(req, credentials.Patch{Secret: &secret, AllowSystemScripts: new(true)}); err != nil {
		t.Fatal(err)
	}
	rt.editFlowNode("script", func(node *boards.FlowNode) {
		node.Script = `test "$GOMEMLIMIT" = 'only-for-the-script' || exit 8
/bin/sh -c 'printf "%s" "$SCRIPT_AUTH" > received'
printf '%16375s%s' '' "$SCRIPT_AUTH"
printf '%s %s\n' "$SCRIPT_SCOPE" "$SCRIPT_URL" >&2
printf '%s %s\n' '{{credential.PI_KEY.example.secret}}' "$SCRIPT_LITERAL" >&2
printf '%s\n' "$SCRIPT_AUTH" >&2
`
	})
	rt.play("script")
	rt.waitIdle()
	if data, err := os.ReadFile(filepath.Join(rt.root, "received")); err != nil || string(data) != "owner="+secret {
		t.Fatalf("the child did not receive the literal environment value: %v", err)
	}
	if _, err := os.Stat(filepath.Join(rt.root, "unexpected")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("the shell evaluated the environment value")
	}
	logs := scriptRunLogs(t, rt)
	literal := "{{credential.PI_KEY.example.secret}}"
	wantStderr := "report/review https://example.com\n" + literal + " " + literal + "\nowner=" + strings.Repeat("*", len(secret)) + "\n"
	if len(logs) != 1 || logs[0].Result != "exited" || !logs[0].StdoutTruncated || len(logs[0].Stdout) != 16<<10 ||
		!strings.HasSuffix(logs[0].Stdout, "owner=***") || logs[0].Stderr != wantStderr {
		t.Fatal("script logs did not preserve the output and mask the credential")
	}
	if os.Getenv("SCRIPT_SCOPE") != "inherited" {
		t.Fatal("the worker's environment changed")
	}
	rt.editFlowNode("script", func(node *boards.FlowNode) {
		node.ScriptType, node.OutputType = "python", "text"
		node.Script = "import json, os\nprint('```output', json.dumps(os.environ['SCRIPT_AUTH']), '```', sep='\\n')"
	})
	rt.play("script")
	rt.waitIdle()
	if output := string(rt.board().FlowNode("script").Output); output != `"owner=`+strings.Repeat("*", len(secret)+1)+`"` {
		t.Fatal("the script's JSON result did not mask the multiline credential")
	}
}

func TestSystemScriptFailsBeforeLaunchWhenCredentialIsMissing(t *testing.T) {
	t.Setenv("TOKEN", "inherited-fixture")
	rt := newRunnerTest(t, `{"flowNodes":[{
		"id":"script","type":"system-script","timeoutSeconds":5,"script":"touch launched\nprintf '%s' \"$TOKEN\"",
		"environment":{"TOKEN":"{{credential.PROJECT.DEPLOY_TOKEN.secret}}"}
	}]}`)
	vault, err := credentials.Open(rt.root, filepath.Join(t.TempDir(), "vault"), "")
	if err != nil {
		t.Fatal(err)
	}
	rt.cfg.Credentials = vault
	if err := os.WriteFile(filepath.Join(rt.root, credentials.ProjectManifestFile), []byte(`{
		"version":1,"projectId":"82220f94-a18f-4544-8c16-cc98cf703041",
		"credentials":[{"name":"DEPLOY_TOKEN","scope":"local"}]
	}`), 0600); err != nil {
		t.Fatal(err)
	}
	rt.play("script")
	rt.waitIdle()
	logs := scriptRunLogs(t, rt)
	if len(logs) != 1 || logs[0].Result != "failed" || !strings.Contains(logs[0].Error, "PROJECT.DEPLOY_TOKEN.secret") ||
		rt.board().FlowNode("script").Status != boards.FlowNodeStatusError {
		t.Fatalf("missing credential was not reported: %+v", logs)
	}
	if _, err := os.Stat(filepath.Join(rt.root, "launched")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("the script launched before all credentials resolved")
	}
	catalog := &credentials.Catalog{Store: vault}
	required, err := catalog.Find("PROJECT.DEPLOY_TOKEN")
	if err != nil {
		t.Fatal(err)
	}
	secret := "now-configured"
	if err := catalog.Update(required, credentials.Patch{Secret: &secret, AllowSystemScripts: new(true)}); err != nil {
		t.Fatal(err)
	}
	rt.play("script")
	rt.waitIdle()
	if _, err := os.Stat(filepath.Join(rt.root, "launched")); err != nil {
		t.Fatalf("explicit retry did not read the updated credentials: %v", err)
	}
	if logs = scriptRunLogs(t, rt); len(logs) != 1 || logs[0].Result != "exited" || logs[0].Stdout != strings.Repeat("*", len(secret)) {
		t.Fatal("the project credential was not masked in the script log")
	}
}

func TestSystemScriptDeniesInternalCredentialsBeforeLaunch(t *testing.T) {
	for _, tc := range []struct{ id, field, start string }{
		{credentials.GitPrefix + "example", "secret", "script"},
		{credentials.GitPrefix + "example", "secret", "start"},
		{credentials.Hybridflow, "secret", "script"},
		{credentials.ResourceManager, "url", "start"},
		{credentials.Bitbucket, "secret", "script"},
		{credentials.Bitbucket, "user", "script"},
		{"CODEX_TOKEN", "secret", "start"},
		{"FUTURE.example", "secret", "start"},
	} {
		t.Run(tc.id+"."+tc.field+"/"+tc.start, func(t *testing.T) {
			rt := newRunnerTest(t, `{"flowNodes":[
				{"id":"start","type":"start","onSuccess":{"flowNode":"script"}},
				{"id":"script","type":"system-script","timeoutSeconds":5,"script":"touch launched","onSuccess":{"flowNodes":["next"]}},
				{"id":"next","type":"human","title":"Review"}
			]}`)
			vault, err := credentials.Open(rt.root, filepath.Join(t.TempDir(), "vault"), "")
			if err != nil {
				t.Fatal(err)
			}
			rt.cfg.Credentials = vault
			value := credentials.Values{Secret: "opaque-fixture", User: "user-fixture", URL: "https://internal.example.test"}
			if tc.id == credentials.ResourceManager {
				vault.SetLaunch(tc.id, value)
			} else if err := vault.Put(tc.id, value); err != nil {
				t.Fatal(err)
			}
			ref := "{{credential." + tc.id + "." + tc.field + "}}"
			rt.editFlowNode("script", func(node *boards.FlowNode) {
				node.Environment = map[string]string{"SCRIPT_INPUT": "literal-fixture" + ref}
			})
			rt.play(tc.start)
			rt.waitIdle()
			logs := scriptRunLogs(t, rt)
			if len(logs) != 1 || logs[0].Result != "failed" || logs[0].ExitCode != nil ||
				logs[0].Stdout != "" || logs[0].Stderr != "" || !strings.Contains(logs[0].Error, ref) ||
				!strings.Contains(logs[0].Error, "SCRIPT_INPUT") || !strings.Contains(logs[0].Error, "worker") {
				t.Fatal("expected a pre-launch diagnostic with the field, reference and permitted usage")
			}
			for _, private := range []string{value.Secret, value.User, value.URL, "literal-fixture"} {
				if strings.Contains(logs[0].Error, private) {
					t.Fatal("the diagnostic disclosed a value")
				}
			}
			session, err := rt.runner.Terminals.Get(logs[0].TerminalID)
			if err != nil || session.Info().Error != logs[0].Error {
				t.Fatal("the terminal did not report the same safe diagnostic")
			}
			if _, err := os.Stat(filepath.Join(rt.root, "launched")); !errors.Is(err, os.ErrNotExist) ||
				rt.board().FlowNode("script").Status != boards.FlowNodeStatusError || rt.board().FlowNode("next").Status == boards.FlowNodeStatusTodo {
				t.Fatal("a denied reference started the script or continued the chain")
			}
			if vault.Values(tc.id) != value {
				t.Fatal("internal access to the credential changed")
			}
		})
	}
}

func TestSystemScriptFailureNeedsExplicitPlay(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"start","type":"start","onSuccess":{"flowNode":"script"}},
		{"id":"script","type":"system-script","timeoutSeconds":5,
		 "script":"echo attempt >> attempts\nexit 3\n"}
	]}`)
	rt.play("start")
	rt.waitIdle()
	if script := rt.board().FlowNode("script"); script.Status != boards.FlowNodeStatusError {
		t.Fatalf("unrouted exit status = %s", script.Status)
	}
	rt.play("start")
	rt.waitIdle()
	if logs := scriptRunLogs(t, rt); len(logs) != 0 {
		t.Fatalf("arrival retried a failed script: %+v", logs)
	}
	rt.editFlowNode("script", func(node *boards.FlowNode) { node.Script = "echo attempt >> attempts\n" })
	rt.play("script")
	rt.waitIdle()
	attempts, err := os.ReadFile(filepath.Join(rt.root, "attempts"))
	if err != nil || string(attempts) != "attempt\nattempt\n" || rt.board().FlowNode("script").Status != boards.FlowNodeStatusDone {
		t.Fatalf("manual replay wrote %q, error = %v", attempts, err)
	}
}

func TestSystemScriptStopsDescendants(t *testing.T) {
	for _, test := range []struct {
		result  string
		timeout int
		status  string
	}{
		{"cancelled", 30, boards.FlowNodeStatusInterrupted},
		{"timed-out", 2, boards.FlowNodeStatusError},
	} {
		t.Run(test.result, func(t *testing.T) {
			source := `printf 'started\n'
setsid /bin/sh -c 'echo "$$" > child-pid; exec sleep 60' &
wait
`
			rt := newRunnerTest(t, `{"flowNodes":[{"id":"script","type":"system-script"}]}`)
			rt.editFlowNode("script", func(node *boards.FlowNode) {
				node.Script, node.TimeoutSeconds = source, test.timeout
			})
			rt.play("script")
			var pid int
			rt.waitFor("the detached child PID", func() bool {
				data, _ := os.ReadFile(filepath.Join(rt.root, "child-pid"))
				pid, _ = strconv.Atoi(strings.TrimSpace(string(data)))
				return pid > 0
			})
			if test.result == "cancelled" {
				rt.stop()
			}
			rt.waitIdle()
			if err := syscall.Kill(pid, 0); !errors.Is(err, syscall.ESRCH) {
				t.Fatalf("child %d is still alive: %v", pid, err)
			}
			if status := rt.board().FlowNode("script").Status; status != test.status {
				t.Fatalf("script status = %s, want %s", status, test.status)
			}
			logs := scriptRunLogs(t, rt)
			if len(logs) != 1 || logs[0].Result != test.result || logs[0].ExitCode != nil || logs[0].Stdout != "started\n" {
				t.Fatalf("script logs: %+v", logs)
			}
		})
	}
}

func scriptRunLogs(t *testing.T, rt *runnerTest) []runstate.SystemScriptLogDto {
	t.Helper()
	service := &Service{cfg: rt.cfg, hub: rt.hub, chainRunner: rt.runner}
	path := "/hybridflow-runner/chain-runs/" + rt.last().ID + "/script-logs"
	reply := do(service, httptest.NewRequest(http.MethodGet, path, nil))
	var result struct {
		Scripts []runstate.SystemScriptLogDto `json:"scripts"`
	}
	if reply.Code != http.StatusOK || json.Unmarshal(reply.Body.Bytes(), &result) != nil {
		t.Fatalf("script logs returned HTTP %d: %s", reply.Code, reply.Body.String())
	}
	return result.Scripts
}

func TestScriptInterpreters(t *testing.T) {
	for _, tc := range []struct{ kind, source, module, contents string }{
		{"python", `import os, sys
from report import label
print(label, os.environ["SCOPE"])
print("review", file=sys.stderr)
sys.exit(7)`, "report.py", "label = 'python'"},
		{"nodejs", `const label = require('./report.cjs')
console.log(label, process.env.SCOPE)
console.error('review')
process.exitCode = 7`, "report.cjs", "module.exports = 'nodejs'"},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			rt := newRunnerTest(t, `{"flowNodes":[
				{"id":"script","type":"system-script","timeoutSeconds":10,"workingFolder":"/project",
				 "environment":{"SCOPE":"annual report"},"onSuccess":{"flowNodes":["review"]},
				 "routes":[{"condition":"7","flowNode":"review"}]},
				{"id":"review","title":"Review"}]}`)
			folder := filepath.Join(rt.root, "project")
			if err := os.Mkdir(folder, 0755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(folder, tc.module), []byte(tc.contents), 0644); err != nil {
				t.Fatal(err)
			}
			rt.editFlowNode("script", func(n *boards.FlowNode) {
				n.ScriptType, n.Script = tc.kind, tc.source
			})
			rt.play("script")
			rt.waitIdle()
			logs := scriptRunLogs(t, rt)
			if len(logs) != 1 || logs[0].Stdout != tc.kind+" annual report\n" || logs[0].Stderr != "review\n" ||
				string(rt.board().FlowNode("script").Output) != `{"exitCode":7}` || rt.board().FlowNode("review").Status != boards.FlowNodeStatusTodo {
				t.Fatalf("unexpected execution: %+v", logs)
			}
		})
	}
}

func TestUnknownScriptTypeNeverRunsAsShell(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[{"id":"script","type":"system-script","scriptType":"unknown","script":"touch launched","timeoutSeconds":10}]}`)
	rt.play("script")
	rt.waitIdle()
	logs := scriptRunLogs(t, rt)
	if len(logs) != 1 || logs[0].Result != "failed" || !strings.Contains(logs[0].Error, "unsupported script type") {
		t.Fatalf("unexpected result: %+v", logs)
	}
	if _, err := os.Stat(filepath.Join(rt.root, "launched")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("unexpected shell execution")
	}
}
