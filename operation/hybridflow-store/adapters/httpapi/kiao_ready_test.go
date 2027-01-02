package httpapi_test

import (
	"fmt"
	"net/http"
	"testing"

	"kiao/hybridflow-store/adapters/httpapi"
	"kiao/hybridflow-store/core/entities"
)

func TestKiaoReadyActivationOverHTTP(t *testing.T) {
	handler, _ := serve(t)
	call(t, handler, http.MethodPost, "/boards", `{"name":"Boot"}`)
	const path = "/boards/boot/flow-nodes"
	const id = "00000000-0000-4000-8000-000000000111"
	const node = path + "/" + id
	w := call(t, handler, http.MethodPost, path, `{"flowNodes":[{"id":"`+id+`","type":"kiao-ready"},
		{"type":"kiao-ready","enabled":true,"archived":true}]}`)
	if w.Code != http.StatusCreated {
		t.Fatalf("create = %d: %s", w.Code, w.Body)
	}
	search := func(enabled bool) {
		t.Helper()
		w := call(t, handler, http.MethodGet, "/search?kind=card&type=kiao-ready", "")
		hits := decodeBody[struct{ Hits []entities.SearchHit }](t, w).Hits
		if len(hits) != 1 || hits[0].ID != id || hits[0].Enabled != enabled || hits[0].Board != "boot" {
			t.Fatalf("events = %s", w.Body)
		}
	}
	search(false)
	if w := call(t, handler, http.MethodPost, node+"/play", `{"run":"disabled"}`); w.Code != http.StatusUnprocessableEntity {
		t.Fatalf("disabled claim = %d: %s", w.Code, w.Body)
	}
	for _, patch := range []string{`{"enabled":"true"}`, `{"type":"start","enabled":true}`} {
		if w := call(t, handler, http.MethodPatch, node, patch); w.Code != http.StatusBadRequest {
			t.Fatalf("invalid %s = %d: %s", patch, w.Code, w.Body)
		}
	}
	call(t, handler, http.MethodPatch, node, `{"enabled":true}`)
	search(true)
	w = call(t, handler, http.MethodGet, "/boards/boot/clipboard", "")
	clip := decodeBody[httpapi.BoardClipDto](t, w)
	for _, item := range clip.FlowNodes {
		if !item.Enabled || item.Type != "kiao-ready" {
			t.Fatalf("copy lost activation: %+v", item)
		}
	}
	call(t, handler, http.MethodPatch, node, `{"enabled":false}`)
	search(false)
}

func TestKiaoReadyRunnerOverHTTP(t *testing.T) {
	handler, _ := serve(t)
	call(t, handler, "POST", "/boards", `{"name":"Boot"}`)
	runner := decodeBody[httpapi.RunnerDto](t, call(t, handler, "POST", "/runners", `{"name":"Lab"}`))
	const path = "/boards/boot/flow-nodes"
	const id = "00000000-0000-4000-8000-000000000112"
	const node = path + "/" + id
	settings := fmt.Sprintf(`{"runner":%q}`, runner.ID)
	w := call(t, handler, "POST", path, fmt.Sprintf(`{"flowNodes":[{"id":%q,"type":"kiao-ready","enabled":true,"settings":%s}]}`, id, settings))
	if w.Code != http.StatusCreated {
		t.Fatalf("create = %d: %s", w.Code, w.Body)
	}
	event := decodeBody[httpapi.FlowNodeDto](t, call(t, handler, "GET", node, ""))
	if event.Settings == nil || event.Settings.Runner != runner.ID {
		t.Fatalf("runner lost: %+v", event)
	}
	if w := call(t, handler, "PATCH", node, `{"settings":{"runner":"missing"}}`); w.Code != http.StatusNotFound {
		t.Fatalf("unknown runner = %d: %s", w.Code, w.Body)
	}
	for _, claim := range []string{`{"run":"anonymous"}`, `{"run":"other","runnerId":"other"}`} {
		if w := call(t, handler, "POST", node+"/play", claim); w.Code != http.StatusConflict {
			t.Fatalf("wrong runner = %d: %s", w.Code, w.Body)
		}
	}
	cleared := decodeBody[httpapi.FlowNodeDto](t, call(t, handler, "PATCH", node, `{"settings":{}}`))
	if cleared.Settings != nil || !cleared.Enabled {
		t.Fatalf("clear runner = %+v", cleared)
	}
	call(t, handler, "PATCH", node, `{"settings":`+settings+`}`)
	if w := call(t, handler, "POST", node+"/play", fmt.Sprintf(`{"run":"right","runnerId":%q}`, runner.ID)); w.Code != http.StatusOK {
		t.Fatalf("right runner = %d: %s", w.Code, w.Body)
	}
}

func TestPastingKiaoReadyWithoutItsRunnerDisablesTheCopy(t *testing.T) {
	handler, _ := serve(t)
	const clip = `{"clipboard":{"kind":"kiao-board","version":2,"name":"Boot","workflows":[],"flowNodes":[
        {"id":"missing","type":"kiao-ready","enabled":true,"settings":{"runner":"old-runner"}},
        {"id":"everywhere","type":"kiao-ready","enabled":true}
    ]}}`
	if w := call(t, handler, "POST", "/boards/clipboard", clip); w.Code != http.StatusCreated {
		t.Fatalf("paste status %d: %s", w.Code, w.Body)
	}
	nodes := decodeBody[httpapi.BoardClipDto](t, call(t, handler, "GET", "/boards/boot/clipboard", "")).FlowNodes
	if len(nodes) != 2 || nodes[0].Enabled == nodes[1].Enabled || nodes[0].Settings != nil || nodes[1].Settings != nil {
		t.Fatalf("pasted events = %+v", nodes)
	}
}
