package httpapi_test

import (
	"net/http"
	"slices"
	"strings"
	"testing"

	"kiao/hybridflow-store/adapters/httpapi"
)

func TestRecurringSchedulerHTTP(t *testing.T) {
	handler, _ := serve(t)
	call(t, handler, "POST", "/boards", `{"name":"Timers"}`)
	const nodes = "/boards/timers/flow-nodes"
	w := call(t, handler, "POST", nodes, `{"flowNodes":[{"type":"scheduler","at":"daily 09:00"}]}`)
	made := decodeBody[map[string][]httpapi.FlowNodeDto](t, w)["flowNodes"][0]
	path := nodes + "/" + made.ID
	call(t, handler, "POST", path+"/play", `{"run":"r"}`)
	var previous int64
	for range 2 {
		w = call(t, handler, "POST", path+"/played", `{"run":"r","repeatAt":"daily 09:00","status":"done","output":123}`)
		if w.Code != http.StatusOK {
			t.Fatalf("occurrence = %d %s", w.Code, w.Body.String())
		}
		got := decodeBody[httpapi.FlowNodeDto](t, call(t, handler, "GET", path, ""))
		if got.Run != "r" || got.Status != "ready" || !got.Repeatable || got.Completion <= previous || string(got.Output) != "123" {
			t.Fatalf("occurrence = %+v", got)
		}
		previous = got.Completion
	}
	if w := call(t, handler, "POST", path+"/play", `{"run":"other"}`); w.Code != http.StatusConflict {
		t.Fatalf("second claim = %d %s", w.Code, w.Body.String())
	}
	call(t, handler, "POST", path+"/played", `{"run":"r","status":"ready"}`)
	if got := decodeBody[httpapi.FlowNodeDto](t, call(t, handler, "GET", path, "")); got.Run != "" || got.Status != "ready" {
		t.Fatalf("stopped = %+v", got)
	}
	log := decodeBody[map[string]string](t, call(t, handler, "GET", "/flow-nodes/"+made.ID+"/audit-log", ""))["auditLog"]
	var transitions []string
	for line := range strings.SplitSeq(log, "\n") {
		_, transition, _ := strings.Cut(line, " ")
		transitions = append(transitions, transition)
	}
	want := []string{"running → ready", "ready → running", "running → ready", "ready → running"}
	if !slices.Equal(transitions, want) {
		t.Errorf("audit transitions = %q, want %q", transitions, want)
	}
}

func TestStoppedSchedulerReturnsToReadyAndAcceptsANewArrival(t *testing.T) {
	handler, _ := serve(t)
	call(t, handler, "POST", "/boards", `{"name":"Timers"}`)
	const nodes = "/boards/timers/flow-nodes"
	w := call(t, handler, "POST", nodes, `{"flowNodes":[{"type":"scheduler","duration":"30m"}]}`)
	made := decodeBody[map[string][]httpapi.FlowNodeDto](t, w)["flowNodes"][0]
	path := nodes + "/" + made.ID
	call(t, handler, "POST", path+"/play", `{"run":"old"}`)
	w = call(t, handler, "POST", path+"/played", `{"run":"old","status":"interrupted"}`)
	if got := decodeBody[httpapi.FlowNodeDto](t, w); w.Code != http.StatusOK || got.Status != "ready" || got.Run != "" {
		t.Fatalf("stopped Scheduler = %+v", got)
	}
	w = call(t, handler, "POST", path+"/play", `{"run":"new","afterPredecessor":true}`)
	if w.Code != http.StatusOK {
		t.Fatalf("new arrival = %d %s", w.Code, w.Body.String())
	}
	if got := decodeBody[httpapi.FlowNodeDto](t, w); got.Run != "new" || got.Status != "running" {
		t.Fatalf("new claim = %+v", got)
	}
}
