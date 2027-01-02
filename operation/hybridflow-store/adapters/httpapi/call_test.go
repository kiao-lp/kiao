package httpapi_test

import (
	"encoding/json"
	"net/http"
	"os"
	"testing"

	"kiao/hybridflow-store/adapters/httpapi"
)

func TestCallTaskContract(t *testing.T) {
	handler, _ := serve(t)
	for _, name := range []string{"Source", "Destination"} {
		call(t, handler, "POST", "/boards", `{"name":"`+name+`"}`)
	}
	const start = "11111111-1111-4111-8111-111111111111"
	const path = "/boards/source/flow-nodes"
	call(t, handler, "POST", "/boards/destination/flow-nodes", `{"flowNodes":[{"id":"`+start+`","type":"start"}]}`)
	data, err := os.ReadFile("../../../../testdata/hybridflow/calls.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []httpapi.NewFlowNodeDto
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	res := call(t, handler, "POST", path, `{"flowNodes":`+string(data)+`}`)
	if res.Code != http.StatusCreated {
		t.Fatal(res.Body)
	}
	nodes := decodeBody[struct{ FlowNodes []httpapi.FlowNodeDto }](t, res).FlowNodes
	for i, want := range cases {
		got := nodes[i]
		if got.Type != "call" || got.Call == nil || *got.Call != *want.Call || got.Body != want.Body {
			t.Fatalf("saved call %d = %+v", i, got)
		}
	}
	url := path + "/" + nodes[0].ID
	for _, patch := range []string{
		`{"call":{"value":"unknown"}}`, `{"call":{"startId":"bad"}}`,
		`{"type":"human","call":{"startId":"` + start + `"}}`,
		`{"call":{"startId":"` + nodes[1].ID + `"}}`,
	} {
		if w := call(t, handler, "PATCH", url, patch); w.Code != http.StatusBadRequest {
			t.Fatalf("invalid %s = %d: %s", patch, w.Code, w.Body)
		}
	}
	call(t, handler, "PATCH", url, `{"call":{}}`)
	if w := call(t, handler, "POST", url+"/play", `{"run":"incomplete"}`); w.Code != http.StatusUnprocessableEntity {
		t.Fatalf("call without target: %d %s", w.Code, w.Body)
	}
	w := call(t, handler, "PATCH", url, `{"call":{"startId":"`+start+`","value":"input","wait":true}}`)
	if got := decodeBody[httpapi.FlowNodeDto](t, w).Call; got == nil || !got.Wait || got.StartID != start || got.Value != "input" {
		t.Fatal(w.Body)
	}
	w = call(t, handler, "PATCH", url, `{"type":"human"}`)
	if got := decodeBody[httpapi.FlowNodeDto](t, w); got.Call != nil || got.Type != "human" {
		t.Fatal(w.Body)
	}
}

func TestPastedCallUsesCopiedStart(t *testing.T) {
	handler, _ := serve(t)
	w := call(t, handler, "POST", "/boards/clipboard", `{"clipboard":{"kind":"kiao-board","version":2,"name":"Copy","workflows":[],"flowNodes":[
		{"id":"call","type":"call","body":"payload","call":{"startId":"target","value":"description"}},
		{"id":"target","type":"start"}]}}`)
	if w.Code != http.StatusCreated {
		t.Fatal(w.Body)
	}
	board := decodeBody[httpapi.BoardDetailDto](t, call(t, handler, "GET", "/boards/copy", ""))
	var target, called string
	for _, n := range board.FlowNodes {
		if n.Type == "start" {
			target = n.ID
		}
		if n.Call != nil && n.Body == "payload" {
			called = n.Call.StartID
		}
	}
	if target == "" || target == "target" || target != called {
		t.Fatalf("copy = %+v", board.FlowNodes)
	}
}
