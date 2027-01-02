package boards

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestFinishDistinguishesMissingOutputFromJSONNull(t *testing.T) {
	posted := make(chan json.RawMessage, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			var payload struct{ Output json.RawMessage }
			if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
				t.Error(err)
				http.Error(w, "invalid payload", http.StatusBadRequest)
				return
			}
			posted <- payload.Output
		}
		_, _ = w.Write([]byte(`{"flowNodes":[]}`))
	}))
	t.Cleanup(server.Close)
	store := NewHybridflowStore(server.URL, "")
	for _, output := range []json.RawMessage{nil, json.RawMessage("null")} {
		if _, err := store.Finish("board", "card", "run", PlayResult{Status: FlowNodeStatusDone, Output: output}); err != nil {
			t.Fatal(err)
		}
		select {
		case got := <-posted:
			if string(got) != string(output) {
				t.Errorf("posted output %q, want %q", got, output)
			}
		default:
			t.Fatal("no completion request was posted")
		}
	}
}

func TestOutputContract(t *testing.T) {
	contract, err := CompileOutput(json.RawMessage(`{"type":"object","required":["message"],"properties":{"message":{"type":"string"}},"additionalProperties":false}`))
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct{ name, message, want string }{
		{"valid", "Done.\n```output\n{\"message\": \"hello\"}\n```", `{"message":"hello"}`},
		{"crlf", "```output\r\n{\"message\":\"hello\"}\r\n```", `{"message":"hello"}`},
		{"missing", "Done.", ""},
		{"json fence", "```json\n{\"message\":\"hello\"}\n```", ""},
		{"unclosed", "```output\n{}", ""},
		{"invalid json", "```output\n{\n```", ""},
		{"wrong type", "```output\n{\"message\":42}\n```", ""},
		{"missing field", "```output\n{}\n```", ""},
		{"extra field", "```output\n{\"message\":\"hi\",\"extra\":1}\n```", ""},
		{"multiple", "```output\n{}\n```\n```output\n{}\n```", ""},
		{"nested example", "````markdown\n```output\n{}\n```\n````", ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			output, err := contract.Extract(test.message)
			if test.want == "" {
				if err == nil {
					t.Fatalf("accepted %q", test.message)
				}
				return
			}
			if err != nil || string(output) != test.want {
				t.Fatalf("output = %s, %v", output, err)
			}
		})
	}
	for _, part := range []string{"Do the work", "```output", `"required":["message"]`, "final message"} {
		if !strings.Contains(contract.Prompt("Do the work"), part) {
			t.Errorf("prompt missing %q", part)
		}
	}
}

func TestOutputSchemaReferencesAndScalars(t *testing.T) {
	for _, test := range []struct{ schema, message, want string }{
		{`{"$defs":{"message":{"type":"string"}},"$ref":"#/$defs/message"}`, "```output\n\"hello\"\n```", `"hello"`},
		{`true`, "```output\nnull\n```", "null"},
		{`{"type":"array","items":{"type":"integer"}}`, "```output\n[0,9007199254740993]\n```", "[0,9007199254740993]"},
	} {
		contract, err := CompileOutput(json.RawMessage(test.schema))
		if err != nil {
			t.Fatal(err)
		}
		got, err := contract.Extract(test.message)
		if err != nil || string(got) != test.want {
			t.Fatalf("output = %s, %v", got, err)
		}
	}
	for _, raw := range []string{`{"type":"strng"}`, `42`, `{"$ref":"file:///missing-schema.json"}`} {
		if _, err := CompileOutput(json.RawMessage(raw)); err == nil {
			t.Errorf("accepted schema %s", raw)
		}
	}
}

func TestRenderInput(t *testing.T) {
	input := json.RawMessage(`{"message":"hello {{input.other}}","nested":{"items":["one",{"ok":false}]},"count":9007199254740993,"empty":"","nil":null}`)
	context := NodeContext{Input: input}
	for _, test := range []struct{ prompt, want string }{
		{"Say {{input.message}}", "Say hello {{input.other}}"},
		{"{{ input.nested.items.1.ok }} / {{input.count}} / {{input.nil}}", "false / 9007199254740993 / null"},
		{"{{input.nested.items.0}}", "one"},
		{"before{{input.empty}}after", "beforeafter"},
		{"{{input.nested}}", `{"items":["one",{"ok":false}]}`},
	} {
		got, err := context.Render(test.prompt)
		if err != nil || got != test.want {
			t.Errorf("render %q = %q, %v", test.prompt, got, err)
		}
	}
	for _, prompt := range []string{"{{input.missing}}", "{{input.nested.items.9}}", "{{input.count.field}}"} {
		if _, err := context.Render(prompt); err == nil {
			t.Errorf("accepted %q", prompt)
		}
	}
	if _, err := (NodeContext{}).Render("{{input.message}}"); err == nil {
		t.Error("missing predecessor accepted")
	}
	if got, err := (NodeContext{}).Render("No input"); err != nil || got != "No input" {
		t.Fatal(got, err)
	}
}

func TestRenderRole(t *testing.T) {
	board := BoardContent{FlowNodes: []FlowNode{
		{ID: "task"},
		{Type: flowNodeTypeRole, RoleID: "Review-Team", People: []string{`"Alex Rivera" <alex@example.com>`, "{{input.name}}"}},
		{Type: flowNodeTypeRole, RoleID: "empty"},
		{Type: flowNodeTypeRole, RoleID: "hidden", Archived: true, People: []string{"Hidden"}},
	}}
	values := board.NodeContext(board.FlowNode("task"))
	got, err := values.Render("People: {{ role.Review-Team }} ({{role.empty}})")
	if want := `People: "Alex Rivera" <alex@example.com>, {{input.name}} ()`; got != want || err != nil {
		t.Fatalf("render = %q, %v; want %q", got, err, want)
	}
	for _, id := range []string{"missing", "hidden", "review-team"} {
		if _, err := values.Render("{{role." + id + "}}"); err == nil {
			t.Errorf("resolved unknown role %q", id)
		}
	}
}

func TestRenderWorkflowFolder(t *testing.T) {
	for _, test := range []struct{ folder, want string }{
		{"/runs/release", "Folder /runs/release, copy /runs/release/brief.md"},
		{"runs/{{workflow.issueId}}", "Folder /runs/release, copy /runs/release/brief.md"},
		{"runs/{{role.destination}}", "Folder /runs/release, copy /runs/release/brief.md"},
		{"/{{workflow.issueId}}/..", "Folder /, copy /brief.md"},
		{"/", "Folder /, copy /brief.md"},
	} {
		values := NodeContext{
			Workflow: &Workflow{ContextGroup: ContextGroup{Values: map[string]json.RawMessage{"issueId": json.RawMessage(`"release"`)}}, WorkflowFolder: test.folder},
			Roles:    map[string]string{"destination": "release"},
		}
		got, err := values.Render("Folder {{workflowFolder}}, copy {{ workflowFolder }}/brief.md")
		if err != nil || got != test.want {
			t.Errorf("render folder %q = %q, %v", test.folder, got, err)
		}
	}
	if _, err := (NodeContext{}).Render("{{workflowFolder}}/brief.md"); err == nil {
		t.Error("resolved a missing workflow folder")
	}
	for _, folder := range []string{"{{workflow.missing}}", "{{workflowFolder}}", "{{workflow.id}}", "/{{workflow.name}}/../../outside"} {
		values := NodeContext{Workflow: &Workflow{ContextGroup: ContextGroup{Name: "release"}, WorkflowFolder: folder}}
		if _, err := values.Render("{{workflowFolder}}"); err == nil {
			t.Errorf("resolved an invalid workflow folder %q", folder)
		}
	}
}

func TestBoardInputUsesSuccessfulPredecessors(t *testing.T) {
	board := BoardContent{FlowNodes: []FlowNode{
		{ID: "one", Status: FlowNodeStatusDone, Output: json.RawMessage(`{"message":"hello"}`), OnSuccess: FlowNodeSuccess{FlowNode: "next"}},
		{ID: "next"},
	}}
	if got := string(board.Input("next")); got != `{"message":"hello"}` {
		t.Fatal(got)
	}
	board.FlowNodes[0].Status = FlowNodeStatusError
	if got := board.Input("next"); got != nil {
		t.Fatalf("stale output used: %s", got)
	}
	board.FlowNodes[0].Status = FlowNodeStatusDone
	board.FlowNodes = append(board.FlowNodes, FlowNode{ID: "two", Status: FlowNodeStatusDone, Output: json.RawMessage(`42`), OnSuccess: FlowNodeSuccess{FlowNode: "next"}})
	if got := string(board.Input("next")); got != `[{"message":"hello"},42]` {
		t.Fatal(got)
	}
	board.FlowNodes[0].Archived = true
	if got := string(board.Input("next")); got != `42` {
		t.Fatal(got)
	}
}

func TestScriptOutputUsesTheDeclaredContractOnly(t *testing.T) {
	contract, err := CompileOutput(json.RawMessage(`{"type":"object","required":["exitCode"]}`))
	if err != nil {
		t.Fatal(err)
	}
	block := "```output\n{\"exitCode\":7,\"text\":\"done\"}\n```"
	for _, tc := range []struct {
		contract     *OutputContract
		stdout, want string
	}{
		{nil, block, `{"exitCode":0}`},
		{contract, "only diagnostics", `{"exitCode":0}`},
		{contract, block, `{"exitCode":7,"text":"done"}`},
	} {
		if got, err := tc.contract.ScriptOutput(tc.stdout, 0); err != nil || string(got) != tc.want {
			t.Errorf("got %s, %v, want %s", got, err, tc.want)
		}
	}
}
