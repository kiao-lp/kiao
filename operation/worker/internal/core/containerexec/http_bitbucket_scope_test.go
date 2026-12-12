package containerexec

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"

	"kiao/worker/internal/core/httpbroker"
)

func TestHTTPPipelineUUID(t *testing.T) {
	const run = "{01234567-89ab-cdef-0123-456789abcdef}"
	const step = "{11111111-2222-3333-4444-555555555555}"
	const route = "/2.0/repositories/{workspace}/{repo}/pipelines/{run}"
	const get = "bitbucket.pipeline.get"
	const log = "bitbucket.pipeline.log"
	const stop = "bitbucket.pipeline.stop"
	var reads, writes atomic.Int32
	var foreignStep atomic.Bool
	expected := "/2.0/repositories/team/app/pipelines/" + url.QueryEscape(run)
	f := newWireFixture(t, "bitbucket", func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.EscapedPath()
		if r.Method == "GET" {
			reads.Add(1)
		}
		switch path {
		case expected:
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(wireObject{"uuid": run, "state": "COMPLETED"})
		case expected + "/steps/" + url.QueryEscape(step):
			uuid := step
			if foreignStep.Load() {
				uuid = run
			}
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(wireObject{"uuid": uuid, "state": "COMPLETED"})
		case expected + "/steps/" + url.QueryEscape(step) + "/log":
			w.Header().Set("Content-Type", "text/plain")
			io.WriteString(w, "line\r\n")
		case expected + "/stopPipeline":
			if r.Method != "POST" {
				t.Error("incorrect stop")
			}
			writes.Add(1)
			w.WriteHeader(204)
		default:
			t.Errorf("unexpected encoded route %s", path)
		}
	})
	res := wireObject{"workspace": "team", "repo": "app", "run": run, "step": step}
	str := stringField()
	declare := func(id, route, field string, keys ...string) {
		op, p := f.operation("GET", route, id, res)
		bindPath(op, p, keys...)
		pr := jsonProjection(op, p, objectFields(wireObject{"uuid": str, "state": str}, "uuid", "state"), "Public", wireObject{"value": "/state"})
		pr["requireEqual"] = []wireObject{equalField("/uuid", "/"+field)}
	}
	declare(get, route, "run", "workspace", "repo", "run")
	declare("bitbucket.checkStep", route+"/steps/{step}", "step", "workspace", "repo", "run", "step")
	f.grants = f.grants[:1]
	op, p := f.operation("GET", route+"/steps/{step}/log", log, res)
	bindPath(op, p, "workspace", "repo", "run", "step")
	op["responses"] = wireObject{"200": wireObject{"description": "Log", "content": content("text/plain", str)}}
	p["response"] = wireObject{"200": wireObject{"bytes": wireObject{"mediaType": "text/plain", "maxBytes": 64}}}
	p["preflight"] = []wireObject{{"operationId": "bitbucket.checkStep"}}
	op, p = f.operation("POST", route+"/stopPipeline", stop, res)
	bindPath(op, p, "workspace", "repo", "run")
	op["responses"] = wireObject{"204": wireObject{"description": "Stopped"}}
	p["response"] = wireObject{"204": wireObject{"empty": true}}
	p["preflight"] = []wireObject{{"operationId": get}}
	invalid := wireObject{"workspace": "team", "repo": "app", "run": "{pipeline}", "step": step}
	f.grants = append(f.grants, httpbroker.Grant{OperationID: get, Resource: invalid, Connection: "bitbucket"})
	f.approve()
	client := f.channel()
	f.invoke(client, get, invalid, nil, 400)
	f.invoke(client, get, wireObject{"workspace": "team", "repo": "other", "run": run, "step": step}, nil, 403)
	if reads.Load() != 0 {
		t.Fatal("invalid pipeline reached provider")
	}
	f.invoke(client, get, res, nil, 200)
	if b := f.invoke(client, log, res, nil, 200); string(b) != "line\r\n" {
		t.Fatal("changed log")
	}
	foreignStep.Store(true)
	before := reads.Load()
	f.invoke(client, log, res, nil, 502)
	if reads.Load() != before+1 {
		t.Fatal("foreign step log dispatched")
	}
	f.invoke(client, stop, res, nil, 204)
	if writes.Load() != 1 {
		t.Fatal("expected one stop")
	}
}

func TestHTTPMergeOutcome(t *testing.T) {
	const merge = "bitbucket.pr.merge"
	const poll = "bitbucket.pr.merge_status"
	const route = "/2.0/repositories/team/app/pullrequests/{pr}/merge"
	const token = "private-provider-job"
	const sha = "1234567890abcdef1234567890abcdef12345678"
	res := wireObject{"pr": "17", "hash": sha}
	var mode atomic.Value
	mode.Store("PENDING")
	var posts, gets atomic.Int32
	f := newWireFixture(t, "bitbucket", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" {
			posts.Add(1)
			w.Header().Set("Location", r.URL.Path+"/task-status/"+token)
			w.WriteHeader(202)
			return
		}
		if !strings.HasSuffix(r.URL.Path, "/17/merge/task-status/"+token) {
			t.Error("unbound task")
		}
		gets.Add(1)
		state := mode.Load().(string)
		pr := "17"
		hash := sha
		if state == "other-pr" {
			state = "SUCCESS"
			pr = "18"
		}
		if state == "other-hash" {
			state = "SUCCESS"
			hash = "other"
		}
		data := wireObject{"task_status": state}
		if state == "SUCCESS" {
			data["merge_result"] = wireObject{"id": pr, "state": "MERGED", "merge_commit": wireObject{"hash": hash}}
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(data)
	})
	op, p := f.operation("POST", route, merge, res)
	bindPath(op, p, "pr")
	op["responses"].(wireObject)["202"] = locationResponse()
	p["response"].(wireObject)["202"] = wireObject{"followUp": poll}
	op, p = f.operation("GET", route+"/task-status/{task}", poll, res)
	bindPath(op, p, "pr")
	op["parameters"] = append(op["parameters"].([]any), wireParam("path", "task"))
	p["poll"] = wireObject{"fromOperation": merge, "pathParameter": "task", "maxAttempts": 5}
	str := stringField()
	result := objectFields(wireObject{"id": str, "state": wireObject{"const": "MERGED"}, "merge_commit": objectFields(wireObject{"hash": str}, "hash")}, "id", "state", "merge_commit")
	provider := objectFields(wireObject{"task_status": wireObject{"enum": []string{"PENDING", "SUCCESS", "FAILED"}}, "merge_result": result}, "task_status")
	pr := jsonProjection(op, p, provider, "Outcome", wireObject{"state": "/task_status", "hash": "/merge_result/merge_commit/hash"})
	when := wireObject{"body": "/task_status", "value": "SUCCESS"}
	pr["requireEqual"] = []wireObject{{"body": "/merge_result/id", "resource": "/pr", "when": when}, {"body": "/merge_result/merge_commit/hash", "resource": "/hash", "when": when}}
	f.approve(wireObject{"Outcome": objectFields(wireObject{"state": str, "hash": str}, "state")})
	client := f.channel()
	ack := f.invoke(client, merge, res, nil, 202)
	var handle wireObject
	if json.Unmarshal(ack, &handle) != nil || len(handle) != 1 || bytes.Contains(ack, []byte(token)) {
		t.Fatal("non-private acknowledgement")
	}
	for _, tc := range []struct {
		mode   string
		status int
	}{{"PENDING", 200}, {"other-pr", 502}, {"other-hash", 502}, {"FAILED", 200}, {"SUCCESS", 200}} {
		mode.Store(tc.mode)
		out := f.invoke(client, poll, res, handle, tc.status)
		if tc.status == 200 && !bytes.Contains(out, []byte(tc.mode)) {
			t.Fatalf("missing task state %s", tc.mode)
		}
		if tc.mode == "SUCCESS" && !bytes.Contains(out, []byte(sha)) {
			t.Fatal("missing merge hash")
		}
	}
	f.invoke(client, poll, res, handle, 429)
	if posts.Load() != 1 || gets.Load() != 5 || strings.Contains(f.audit.String(), token) {
		t.Fatal("poll escaped its attempt limit or leaked the provider task")
	}
}
