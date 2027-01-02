package runnerhttp

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"kiao/worker/internal/hybridflow-runner/boards"
)

func TestScriptExportsToGatewayAndScriptEnvironment(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[
		{"id":"report","type":"value","valueType":"json-schema","value":{"type":"object","required":["revision","ready"]}},
		{"id":"produce","type":"system-script","scriptType":"python","timeoutSeconds":5,
		 "outputType":"report","onSuccess":{"flowNodes":["route"]},"routes":[{"condition":"7","flowNode":"route"}]},
		{"id":"route","type":"exclusive-gateway","onSuccess":{"flowNodes":["consume","wrong"]},
		 "routes":[{"condition":"input.ready == true","flowNode":"consume"},{"condition":"true","flowNode":"wrong"}]},
		{"id":"consume","type":"system-script","inputType":"report","timeoutSeconds":5,
		 "environment":{"REVISION":"{{input.revision}}"},"script":"printf '%s' \"$REVISION\""},
		{"id":"wrong","type":"human","title":"Wrong branch"}
	]}`)
	rt.editFlowNode("produce", func(node *boards.FlowNode) {
		node.Script = "print('progress\\n```output\\n{\"revision\": \"a$(date)\", \"ready\": true}\\n```')\nraise SystemExit(7)"
	})
	rt.play("produce")
	rt.waitIdle()
	board := rt.board()
	if got := string(board.FlowNode("produce").Output); got != `{"revision":"a$(date)","ready":true}` {
		t.Fatalf("export = %s, logs = %+v", got, scriptRunLogs(t, rt))
	}
	logs := scriptRunLogs(t, rt)
	if len(logs) != 2 || logs[0].ExitCode == nil || *logs[0].ExitCode != 7 || logs[1].Stdout != "a$(date)" ||
		string(board.FlowNode("consume").Output) != `{"exitCode":0}` || board.FlowNode("wrong").Status == boards.FlowNodeStatusTodo {
		t.Fatalf("script handoff: %+v", logs)
	}
}

func TestScriptOutputFailuresStopBeforeSuccession(t *testing.T) {
	block := "echo '```output\n{\"revision\":\"v1\"}\n```'\n"
	for _, tc := range []struct{ name, schema, script, problem string }{
		{"unavailable", "absent", "touch launched", "schema"},
		{"invalid schema", "broken", "touch launched", "schema"},
		{"missing", "report", "echo progress", "exit code alone"},
		{"stderr only", "report", strings.TrimSpace(block) + " >&2", "exit code alone"},
		{"duplicate", "report", block + block, "exactly one"},
		{"incomplete", "report", "echo '```output'", "exactly one"},
		{"malformed", "report", "echo '```output\n{\n```'", "valid JSON"},
		{"wrong value", "report", "echo '```output\n{}\n```'", "does not match"},
		{"truncated", "report", block + "printf '%16384s' x", "16 KiB"},
		{"unrouted", "report", block + "exit 9", "exited with code 9"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rt := newRunnerTest(t, `{"flowNodes":[
				{"id":"report","type":"value","valueType":"json-schema","value":{"type":"object","required":["revision"]}},
				{"id":"broken","type":"value","valueType":"json-schema","value":{"type":"bad"}},
				{"id":"script","type":"system-script","timeoutSeconds":5,"onSuccess":{"flowNodes":["next"]}},
				{"id":"next","type":"human","title":"Should not run"}
			]}`)
			rt.editFlowNode("script", func(node *boards.FlowNode) {
				node.Script, node.OutputType = tc.script, tc.schema
			})
			rt.play("script")
			rt.waitIdle()
			board, logs := rt.board(), scriptRunLogs(t, rt)
			if len(logs) != 1 || !strings.Contains(logs[0].Error, tc.problem) ||
				board.FlowNode("script").Status != boards.FlowNodeStatusError || len(board.FlowNode("script").Output) > 0 ||
				board.FlowNode("next").Status == boards.FlowNodeStatusTodo {
				t.Fatalf("script failure: %+v, logs = %+v", board.FlowNode("script"), logs)
			}
			if _, err := os.Stat(filepath.Join(rt.root, "launched")); !os.IsNotExist(err) {
				t.Fatal("script started before schema validation")
			}
		})
	}
}
