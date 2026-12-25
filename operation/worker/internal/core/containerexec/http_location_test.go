package containerexec

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"kiao/worker/internal/core/httpbroker"
)

func declareBytes(op, p wireObject, media string, maximum int) {
	schema := wireObject{"type": "string"}
	if media == "application/octet-stream" {
		schema["format"] = "binary"
	}
	op["responses"].(wireObject)["200"] = wireObject{"description": "Complete file", "content": content(media, schema)}
	p["response"] = wireObject{"200": wireObject{"bytes": wireObject{"mediaType": media, "maxBytes": maximum}}}
}

func TestHTTPPrivateDownload(t *testing.T) {
	const signed = "file=guide&sig=private%2Fsignature"
	const signedPath = "/exports/content?" + signed
	const resourcePath = "/v1.0/drives/docs/items/guide/content"
	const dispatchPath = "/files/guide/ticket"
	const id = "sharepoint.file.download"
	var mode atomic.Value
	mode.Store("")
	var first, middle, last, outside atomic.Int32
	foreign := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { outside.Add(1) }))
	defer foreign.Close()
	file := []byte{0xff, 0, 0xea, 0xcd, 0x0a, 0x0d}
	cdn := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		last.Add(1)
		if r.Method != "GET" || r.URL.RequestURI() != signedPath || r.Header.Get("Accept-Encoding") != "identity" ||
			r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" || r.Header.Get("Referer") != "" {
			t.Error("CDN received credentials, a referrer, or a changed signed target")
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Set-Cookie", "private-cookie")
		w.Header().Set("X-Provider", signed)
		switch mode.Load() {
		case "extra-hop":
			http.Redirect(w, r, foreign.URL+"/exports/content", 302)
		case "echo-signature":
			io.WriteString(w, "raw private/signature")
		case "echo-bearer":
			io.WriteString(w, wireBearer)
		case "oversize":
			w.(http.Flusher).Flush()
			w.Write(make([]byte, 65))
		case "partial":
			w.Header().Set("Content-Range", "bytes 0-5/10")
			w.Write(file)
		case "wrong-type":
			w.Header().Set("Content-Type", "text/html")
			w.Write(file)
		default:
			w.Write(file)
		}
	}))
	defer cdn.Close()
	var f *wireFixture
	f = newWireFixture(t, "sharepoint", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.Header.Get("Authorization") != "Bearer "+wireBearer || r.Header.Get("Referer") != "" {
			t.Error("incorrect service request")
		}
		switch r.URL.Path {
		case resourcePath:
			first.Add(1)
			loc := dispatchPath
			if mode.Load() == "wrong-first-origin" {
				loc = foreign.URL + dispatchPath
			}
			http.Redirect(w, r, loc, 302)
		case dispatchPath:
			middle.Add(1)
			loc := cdn.URL + signedPath
			switch mode.Load() {
			case "wrong-second-origin":
				loc = foreign.URL + signedPath
			case "wrong-file":
				loc = strings.Replace(loc, "file=guide", "file=other", 1)
			case "lost-signature":
				loc = cdn.URL + "/exports/content?file=guide"
			case "duplicate-query":
				loc += "&file=other"
			case "different-path":
				loc = cdn.URL + "/elsewhere?" + signed
			case "traversal":
				loc = cdn.URL + "/elsewhere/%2e%2e/exports/content?" + signed
			case "credential-in-location":
				loc = strings.Replace(loc, "private%2Fsignature", wireBearer, 1)
			case "revoked":
				f.active.Store(false)
			}
			http.Redirect(w, r, loc, 302)
		default:
			t.Error("ungranted service path")
		}
	})
	resource := wireObject{"file": "guide"}
	op, p := f.operation("GET", resourcePath, id, resource)
	declareBytes(op, p, "application/octet-stream", 64)
	op["responses"].(wireObject)["302"] = locationResponse()
	p["maxRedirects"] = 2
	f.grants[0].RedirectTargets = []httpbroker.RedirectTarget{
		{URL: f.provider.URL + dispatchPath, ConnectionAuth: true},
		{URL: cdn.URL + "/exports/content?file=guide", SignedQuery: []string{"sig"}},
	}
	f.approve()
	client := f.channel()
	if got := f.invoke(client, id, resource, nil, 200, "application/octet-stream"); !bytes.Equal(got, file) || first.Load() != 1 || middle.Load() != 1 || last.Load() != 1 {
		t.Fatal("private transfer differs")
	}
	for _, tc := range []struct {
		name     string
		mid, cdn int32
		status   int
	}{
		{"wrong-first-origin", 0, 0, 502}, {"wrong-second-origin", 1, 0, 502}, {"wrong-file", 1, 0, 502}, {"lost-signature", 1, 0, 502},
		{"duplicate-query", 1, 0, 502}, {"different-path", 1, 0, 502}, {"traversal", 1, 0, 502}, {"credential-in-location", 1, 0, 502},
		{"extra-hop", 1, 1, 502}, {"echo-signature", 1, 1, 502}, {"echo-bearer", 1, 1, 502}, {"oversize", 1, 1, 502},
		{"partial", 1, 1, 502}, {"wrong-type", 1, 1, 502}, {"revoked", 1, 0, 403},
	} {
		t.Run(tc.name, func(t *testing.T) {
			mode.Store(tc.name)
			a, b, c := first.Load(), middle.Load(), last.Load()
			got := f.invoke(client, id, resource, nil, tc.status)
			if first.Load()-a != 1 || middle.Load()-b != tc.mid || last.Load()-c != tc.cdn || outside.Load() != 0 {
				t.Fatal("incorrect dispatch count")
			}
			for _, v := range []string{wireBearer, "private/signature", "private%2Fsignature", cdn.URL, "private-cookie"} {
				if bytes.Contains(got, []byte(v)) || strings.Contains(f.audit.String(), v) {
					t.Fatal("private transfer data escaped")
				}
			}
		})
	}
	f.active.Store(true)
	// A TLS destination on another port is a separate origin even on the same host.
	f.grants[0].RedirectTargets[1].SignedQuery = nil
	f.grants[0].RedirectTargets[1].ConnectionAuth = true
	if _, err := f.broker.Open(f.grants, f.active.Load); err == nil {
		t.Fatal("authorized credentials at the CDN")
	}
	mode.Store("")
	if got := f.invoke(client, id, resource, nil, 200); !bytes.Equal(got, file) {
		t.Fatal("an open socket lost its original grant")
	}
}

func TestHTTPDiffAndLogBytes(t *testing.T) {
	const base = "/2.0/repositories/team/project/"
	diff := "diff --git a/f b/f\r\n-ancien\n+révisé\t \n"
	log := "étape 1\r\nétape 2\n\n"
	outputs := map[string]string{"pr.diff": diff, "pr.diff_download": diff, "pipeline.log": log, "pipeline.log_download": log}
	for name, want := range outputs {
		t.Run(name, func(t *testing.T) {
			start, end := base+"pullrequests/17/diff", base+"diff/111..222"
			if strings.HasPrefix(name, "pipeline.") {
				start, end = base+"pipelines/17/steps/1/log", base+"logs/17/1"
			}
			var calls atomic.Int32
			f := newWireFixture(t, "bitbucket", func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				if r.Header.Get("Accept") != "text/plain" || r.Header.Get("Authorization") != "Bearer "+wireBearer {
					t.Error("missing scoped read")
				}
				if r.URL.Path == start {
					http.Redirect(w, r, end, http.StatusFound)
					return
				}
				if r.URL.Path != end {
					t.Error("wrong revision or log")
				}
				w.Header().Set("Content-Type", "text/plain; charset=UTF-8")
				io.WriteString(w, want)
			})
			res := wireObject{"repo": "project"}
			op, p := f.operation("GET", start, "bitbucket."+name, res)
			declareBytes(op, p, "text/plain", 128)
			op["responses"].(wireObject)["302"] = locationResponse()
			p["maxRedirects"] = 1
			f.grants[0].RedirectTargets = []httpbroker.RedirectTarget{{URL: f.provider.URL + end, ConnectionAuth: true}}
			f.approve()
			if got := f.invoke(f.channel(), "bitbucket."+name, res, nil, 200, "text/plain"); string(got) != want || calls.Load() != 2 {
				t.Fatal("text bytes changed")
			}
		})
	}
}

func TestHTTPPrivateMergeFollowUp(t *testing.T) {
	const merge = "bitbucket.pr.merge"
	const poll = "bitbucket.pr.merge_status"
	const route = "/repositories/team/project/pullrequests/{pr}/merge"
	const taskID = "provider-task-123"
	var mode atomic.Value
	mode.Store("")
	var writes, reads atomic.Int32
	f := newWireFixture(t, "bitbucket", func(w http.ResponseWriter, r *http.Request) {
		const path = "/repositories/team/project/pullrequests/17/merge"
		if r.Header.Get("Authorization") != "Bearer "+wireBearer {
			t.Error("missing service credential")
		}
		switch r.Method {
		case "POST":
			if r.URL.Path != path {
				t.Error("incorrect PR mutation")
			}
			writes.Add(1)
			loc := path + "/task-status/" + taskID
			switch mode.Load() {
			case "other-pr":
				loc = strings.Replace(loc, "/17/", "/18/", 1)
			case "other-origin":
				loc = "https://foreign.invalid" + loc
			case "extra-query":
				loc += "?token=private"
			}
			w.Header().Set("Location", loc)
			w.WriteHeader(202)
		case "GET":
			reads.Add(1)
			if r.URL.Path != path+"/task-status/"+taskID || r.URL.RawQuery != "" {
				t.Error("foreign poll")
			}
			switch mode.Load() {
			case "pending":
				w.WriteHeader(202)
			case "reflection":
				w.Header().Set("Content-Type", "application/json")
				io.WriteString(w, `{"value":"task provider-task-123"}`)
			default:
				w.Header().Set("Content-Type", "application/json")
				io.WriteString(w, `{"value":"MERGED","private":"provider-task-123"}`)
			}
		default:
			t.Error("unexpected method")
		}
	})
	res, other := wireObject{"pr": "17"}, wireObject{"pr": "18"}
	op, p := f.operation("POST", route, merge, res)
	op["responses"].(wireObject)["202"] = locationResponse()
	op["parameters"] = []any{wireParam("path", "pr")}
	p["response"].(wireObject)["202"] = wireObject{"followUp": poll}
	p["bindings"] = wireObject{"path.pr": wireObject{"fromResource": "/pr"}}
	op, p = f.operation("GET", route+"/task-status/{task}", poll, res)
	op["parameters"] = []any{wireParam("path", "pr"), wireParam("path", "task")}
	op["responses"].(wireObject)["202"] = wireObject{"description": "Still running"}
	p["response"].(wireObject)["202"] = wireObject{"empty": true}
	p["bindings"] = wireObject{"path.pr": wireObject{"fromResource": "/pr"}}
	p["poll"] = wireObject{"fromOperation": merge, "pathParameter": "task"}
	f.grants = append(f.grants, httpbroker.Grant{OperationID: poll, Resource: other, Connection: "bitbucket"})
	f.approve()
	if _, err := f.broker.Open(f.grants[:1], f.active.Load); err == nil {
		t.Fatal("accepted mutation without its poll grant")
	}
	client := f.channel()
	f.invoke(client, poll, res, wireObject{"handle": "unknown"}, 403)
	ack := f.invoke(client, merge, res, nil, 202)
	var handle wireObject
	if json.Unmarshal(ack, &handle) != nil || len(handle) != 1 || handle["handle"] == nil || bytes.Contains(ack, []byte(taskID)) {
		t.Fatal("expected a worker-local handle")
	}
	f.invoke(f.channel(), poll, res, handle, 403)
	f.invoke(client, poll, other, handle, 403)
	f.invoke(client, poll, res, wireObject{"handle": taskID}, 403)
	f.invoke(client, poll, res, wireObject{"url": f.provider.URL + "/task-status/" + taskID}, 400)
	mode.Store("pending")
	f.invoke(client, poll, res, handle, 202)
	mode.Store("")
	if got := f.invoke(client, poll, res, handle, 200); string(got) != `{"value":"MERGED"}` {
		t.Fatal("unexpected status")
	}
	mode.Store("reflection")
	got := f.invoke(client, poll, res, handle, 502)
	if writes.Load() != 1 || reads.Load() != 3 || bytes.Contains(got, []byte(taskID)) || strings.Contains(f.audit.String(), taskID) {
		t.Fatal("poll leaked a task, repeated a mutation or read an unapproved job")
	}
	f.credential("rotated-wire-token")
	f.invoke(client, poll, res, handle, 403)
	f.credential(wireBearer)
	for _, scenario := range []string{"other-pr", "other-origin", "extra-query"} {
		mode.Store(scenario)
		before := writes.Load()
		f.invoke(client, merge, res, nil, 502)
		if writes.Load() != before+1 || reads.Load() != 3 {
			t.Fatal("invalid Location dispatched")
		}
	}
}

func TestHTTPRedirectedDiffstatProjection(t *testing.T) {
	const start = "/2.0/repositories/team/project/pullrequests/17/diffstat"
	const end = "/2.0/repositories/team/project/diffstat/111..222"
	const id = "bitbucket.pr.diffstat"
	var reflection atomic.Bool
	f := newWireFixture(t, "bitbucket", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+wireBearer {
			t.Error("missing service credential")
		}
		switch r.URL.Path {
		case start:
			http.Redirect(w, r, end, 302)
		case end:
			w.Header().Set("Content-Type", "application/json")
			value := "approved.txt"
			if reflection.Load() {
				value = end
			}
			json.NewEncoder(w).Encode(wireObject{"value": value, "private": wireBearer})
		default:
			t.Error("incorrect repository or revision")
		}
	})
	resource := wireObject{"pr": "17", "spec": "111..222"}
	op, p := f.operation("GET", start, id, resource)
	op["responses"].(wireObject)["302"] = locationResponse()
	p["maxRedirects"] = 1
	f.grants[0].RedirectTargets = []httpbroker.RedirectTarget{{URL: f.provider.URL + end, ConnectionAuth: true}}
	f.approve()
	client := f.channel()
	if got := f.invoke(client, id, resource, nil, 200); string(got) != `{"value":"approved.txt"}` {
		t.Fatal("unexpected diffstat projection")
	}
	reflection.Store(true)
	f.invoke(client, id, resource, nil, 502)
}

func TestHTTPPinnedAttachmentDownload(t *testing.T) {
	const id = "jira.attachment.download"
	const location = "/bytes/attachment-12?sig=witness-signature"
	const media = "application/octet-stream"
	data := bytes.Repeat([]byte{0xff, 0, 0x0a}, 12000)
	var reflected []byte
	var echo atomic.Bool
	cdn := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.RequestURI() != location || r.Header.Get("Authorization") != "" {
			t.Error("unexpected private download")
		}
		w.Header().Set("Content-Type", media)
		if echo.Load() {
			w.Write(reflected)
		} else {
			w.Write(data)
		}
	}))
	defer cdn.Close()
	reflected = append(bytes.Repeat([]byte{'r'}, (32<<10)+len(cdn.URL+location)-3), "witness-signature"...)
	f := newWireFixture(t, "jira", func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, cdn.URL+location, 303) })
	res := wireObject{"issue": "QA-1", "sha256": wireDigest(data)}
	op, p := f.operation("GET", "/rest/api/3/attachment/content/12", id, res)
	op["responses"] = wireObject{"200": wireObject{"description": "Attachment", "content": content(media, wireObject{"type": "string", "format": "binary"})}, "303": locationResponse()}
	delete(p, "response")
	p["artifact"] = wireObject{"mediaType": media, "maxBytes": 40000, "sha256FromResource": "/sha256"}
	p["maxRedirects"] = 1
	f.grants[0].RedirectTargets = []httpbroker.RedirectTarget{{URL: cdn.URL + "/bytes/attachment-12", SignedQuery: []string{"sig"}}}
	other := f.grants[0]
	other.Resource = wireObject{"issue": "QA-1", "sha256": wireDigest(reflected)}
	f.grants = append(f.grants, other)
	f.approve()
	client := f.channel()
	if got := f.invoke(client, id, res, nil, 200, media); !bytes.Equal(got, data) {
		t.Fatal("attachment bytes changed")
	}
	echo.Store(true)
	f.invoke(client, id, res, nil, 502)
	// Even the pinned bytes are withheld if the provider embeds its private signature.
	f.invoke(client, id, other.Resource, nil, 502)
}
