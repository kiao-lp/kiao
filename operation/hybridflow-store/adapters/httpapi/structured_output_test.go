package httpapi_test

import (
	"fmt"
	"net/http"
	"testing"

	"kiao/hybridflow-store/adapters/httpapi"
)

func TestStructuredOutputHTTP(t *testing.T) {
	handler, _ := serve(t)
	call(t, handler, "POST", "/boards", `{"name":"Schemas"}`)
	call(t, handler, "POST", "/boards", `{"name":"Tasks"}`)
	const schemaID = "11111111-1111-1111-1111-111111111111"
	const ui = `{"message":{"ui:widget":"textarea"}}`
	w := call(t, handler, "POST", "/boards/schemas/flow-nodes", `{"flowNodes":[{"id":"`+schemaID+`","title":"Greeting","type":"value","valueType":"json-schema","value":{"type":"object"},"uiSchema":`+ui+`}]}`)
	if w.Code != http.StatusCreated {
		t.Fatalf("schema = %d %s", w.Code, w.Body.String())
	}
	values := decodeBody[struct {
		SchemaValues []httpapi.SchemaValueDto `json:"schemaValues"`
	}](t, call(t, handler, "GET", "/schema-values", ""))
	if len(values.SchemaValues) != 1 || values.SchemaValues[0].ID != schemaID || values.SchemaValues[0].BoardSlug != "schemas" {
		t.Fatalf("catalogue = %+v", values)
	}
	if got := values.SchemaValues[0]; string(got.UISchema) != ui || string(got.Value) != `{"type":"object"}` {
		t.Fatalf("schema definition = %+v", got)
	}
	card := "/boards/schemas/flow-nodes/" + schemaID
	if r := call(t, handler, "PATCH", card, `{"uiSchema":[]}`); r.Code != http.StatusBadRequest {
		t.Fatalf("invalid presentation = %d %s", r.Code, r.Body.String())
	}
	renamed := decodeBody[httpapi.FlowNodeDto](t, call(t, handler, "PATCH", card, `{"title":"Greeting form"}`))
	if string(renamed.UISchema) != ui {
		t.Fatalf("rename lost presentation: %+v", renamed)
	}
	cleared := decodeBody[httpapi.FlowNodeDto](t, call(t, handler, "PATCH", card, `{"uiSchema":null}`))
	if cleared.UISchema != nil || string(cleared.Value) != `{"type":"object"}` {
		t.Fatalf("cleared presentation = %+v", cleared)
	}
	if w := call(t, handler, "GET", "/schema-values/"+schemaID, ""); w.Code != http.StatusOK {
		t.Fatalf("resolve = %d %s", w.Code, w.Body.String())
	}
	agent := decodeBody[httpapi.AgentDto](t, call(t, handler, "POST", "/agents", `{"name":"Writer","harness":"claude"}`))
	w = call(t, handler, "POST", "/boards/tasks/flow-nodes", fmt.Sprintf(`{"flowNodes":[{"title":"Write","type":"ai","outputType":%q,"settings":{"agent":%q,"effort":"high","permission":"bypassPermissions","folder":"/"}}]}`, schemaID, agent.ID))
	if w.Code != http.StatusCreated {
		t.Fatalf("task = %d %s", w.Code, w.Body.String())
	}
	made := decodeBody[map[string][]httpapi.FlowNodeDto](t, w)["flowNodes"][0]
	if made.OutputType != schemaID {
		t.Fatalf("output type = %q", made.OutputType)
	}
	path := "/boards/tasks/flow-nodes/" + made.ID
	workflow := decodeBody[httpapi.WorkflowDto](t, call(t, handler, "POST", "/boards/tasks/workflows",
		fmt.Sprintf(`{"name":"Editorial","flowNodes":[%q]}`, made.ID)))
	call(t, handler, "POST", path+"/play", `{"run":"run-1"}`)
	w = call(t, handler, "POST", path+"/played", fmt.Sprintf(
		`{"run":"run-1","status":"done","workflow":{"id":%q,"values":{"name":"Renamed"}}}`, workflow.ID))
	if w.Code != http.StatusBadRequest {
		t.Fatalf("reserved workflow field = %d %s", w.Code, w.Body.String())
	}
	w = call(t, handler, "POST", path+"/played", fmt.Sprintf(
		`{"run":"run-1","status":"done","output":{"message":"hello"},"workflow":{"id":%q,"values":{"approved":true}}}`, workflow.ID))
	if w.Code != http.StatusOK {
		t.Fatalf("completion = %d %s", w.Code, w.Body.String())
	}
	got := decodeBody[httpapi.FlowNodeDto](t, call(t, handler, "GET", path, ""))
	if string(got.Output) != `{"message":"hello"}` || got.Status != "done" {
		t.Fatalf("output = %+v", got)
	}
	board := decodeBody[httpapi.BoardDetailDto](t, call(t, handler, "GET", "/boards/tasks", ""))
	if len(board.Workflows) != 1 || board.Workflows[0].Name != "Editorial" || string(board.Workflows[0].Values) != `{"approved":true}` {
		t.Fatalf("board workflows = %+v", board.Workflows)
	}
	w = call(t, handler, "PATCH", path, fmt.Sprintf(`{"inputType":%q}`, schemaID))
	got = decodeBody[httpapi.FlowNodeDto](t, w)
	if got.InputType != schemaID || got.OutputType != schemaID || len(got.Output) == 0 {
		t.Fatalf("input selection changed task output: %+v", got)
	}
	w = call(t, handler, "PATCH", path, `{"outputType":""}`)
	got = decodeBody[httpapi.FlowNodeDto](t, w)
	if got.InputType != schemaID || got.OutputType != "" || len(got.Output) > 0 {
		t.Fatalf("clear = %+v", got)
	}
}
