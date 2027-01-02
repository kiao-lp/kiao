package httpapi_test

import (
	"net/http"
	"testing"

	"kiao/hybridflow-store/adapters/httpapi"
)

func TestHarnessUsageConditionOverHTTP(t *testing.T) {
	handler, _ := serve(t)
	call(t, handler, http.MethodPost, "/boards", `{"name":"Limits"}`)
	const path = "/boards/limits/flow-nodes"
	const id = "00000000-0000-4000-8000-000000000111"
	w := call(t, handler, http.MethodPost, path, `{"flowNodes":[{"id":"`+id+`","type":"harness-usage",
		"harnessUsage":{"harness":"codex","windowMinutes":300,"operator":"<=","percent":0}}]}`)
	if w.Code != http.StatusCreated {
		t.Fatalf("create = %d: %s", w.Code, w.Body)
	}
	nodePath := path + "/" + id
	node := decodeBody[httpapi.FlowNodeDto](t, call(t, handler, http.MethodGet, nodePath, ""))
	if c := node.HarnessUsage; node.Type != "harness-usage" || c == nil || c.Harness != "codex" ||
		c.WindowMinutes != 300 || c.Operator != "<=" || c.Percent == nil || *c.Percent != 0 {
		t.Fatalf("event = %+v, condition = %+v", node, c)
	}
	for _, invalid := range []string{`{"operator":">"}`, `{"percent":101}`, `{"percent":-1}`, `{"percent":0.5}`,
		`{"windowMinutes":300}`, `{"harness":"codex","windowMinutes":-1}`} {
		w = call(t, handler, http.MethodPatch, nodePath, `{"harnessUsage":`+invalid+`}`)
		if w.Code != http.StatusBadRequest {
			t.Errorf("patch %s = %d: %s", invalid, w.Code, w.Body)
		}
	}
	w = call(t, handler, http.MethodPatch, nodePath, `{"harnessUsage":{"harness":"claude","operator":">="}}`)
	node = decodeBody[httpapi.FlowNodeDto](t, w)
	if c := node.HarnessUsage; w.Code != http.StatusOK || c == nil || c.Harness != "claude" || c.WindowMinutes != 0 || c.Percent != nil {
		t.Fatalf("switching harness should replace the condition: %s", w.Body)
	}
}
