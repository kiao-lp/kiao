package containerexec

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"

	"kiao/worker/internal/core/httpbroker"
)

func TestHTTPScopedPagination(t *testing.T) {
	for _, mode := range []string{"link", "cursor", "offset"} {
		t.Run(mode, func(t *testing.T) {
			var scenario atomic.Value
			scenario.Store("")
			var reads atomic.Int32
			const id = "jira.filter.list"
			const token = "private-continuation"
			const route = "/rest/api/3/filter/search"
			const jql = "project = QA"
			key := "cursor"
			if mode == "offset" {
				key = "startAt"
			}
			f := newWireFixture(t, "jira", func(w http.ResponseWriter, r *http.Request) {
				reads.Add(1)
				q := r.URL.Query()
				if r.Method != "GET" || r.URL.Path != route || q.Get("expand") != "jql" {
					t.Error("changed route or scope")
				}
				cursor := q.Get(key)
				second := cursor == "2" || cursor == token
				rows := []wireObject{{"id": "7", "jql": "project = DEV", "name": "foreign"}, {"id": "8", "jql": jql, "name": "unmatched pair"}}
				if second {
					rows = []wireObject{{"id": "7", "jql": jql, "name": "allowed"}}
				}
				body := wireObject{"values": rows}
				last := second
				if scenario.Load() == "over-limit" && second {
					last = false
				}
				switch mode {
				case "offset":
					if cursor != "0" && cursor != "2" {
						t.Error("wrong offset")
					}
					offset := 0
					if second {
						offset = 2
					}
					total := 3
					if scenario.Load() == "drift" && second {
						total = 4
					}
					if scenario.Load() == "over-limit" {
						total = 4
					}
					if scenario.Load() == "wrong-offset" {
						offset++
					}
					if scenario.Load() == "no-progress" {
						body["values"] = []wireObject{}
					}
					body["startAt"] = offset
					body["total"] = total
				default:
					if !last {
						next := token
						if mode == "link" {
							params := url.Values{"expand": {"jql"}, key: {token}}
							next = "?" + params.Encode()
							switch scenario.Load() {
							case "relative-path":
								next = "search" + next
							case "absolute-path":
								next = route + next
							case "foreign-path":
								next = "/other" + next
							case "foreign-filter":
								next = "?expand=all&cursor=" + token
							case "foreign-host":
								next = "//other.invalid" + route + next
							}
						}
						body["next"] = next
					}
					body["last"] = last
					if scenario.Load() == "false-end" {
						delete(body, "next")
					}
				}
				w.Header().Set("Content-Type", "application/json")
				json.NewEncoder(w).Encode(body)
			})
			str := stringField()
			integer := wireObject{"type": "integer", "minimum": 0}
			tuple := objectFields(wireObject{"id": str, "jql": str}, "id", "jql")
			row := objectFields(wireObject{"id": str, "jql": str, "name": str}, "id", "jql", "name")
			res := wireObject{"filters": []any{wireObject{"id": "7", "jql": jql}, wireObject{"id": "8", "jql": "project = OPS"}}}
			op, p := f.operation("GET", route, id, res)
			q := wireParam("query", key)
			q["required"] = false
			if mode == "offset" {
				q["schema"] = integer
				q["required"] = true
			}
			op["parameters"] = []any{q, wireParam("query", "expand")}
			p["bindings"] = wireObject{"query.expand": wireObject{"const": "jql"}}
			source := objectFields(wireObject{"values": arrayOf(row), "next": str, "startAt": integer, "total": integer, "last": wireObject{"type": "boolean"}}, "values")
			pr := jsonProjection(op, p, source, "Page", wireObject{"rows": "/values"})
			pr["filterRows"] = wireObject{"rows": wireObject{"allow": "/filters", "fields": wireObject{"/id": "/id", "/jql": "/jql"}}}
			page := wireObject{"mode": mode, "items": "rows", "query": key, "maxPages": 2}
			if mode == "offset" {
				page["offset"] = "/startAt"
				page["total"] = "/total"
			} else {
				page["next"] = "/next"
				page["last"] = "/last"
			}
			p["pagination"] = page
			publicRows := arrayOf(objectFields(wireObject{"id": str, "name": str}, "id", "name"))
			publicRows["minItems"] = 1
			f.approve(wireObject{"Resource": objectFields(wireObject{"filters": arrayOf(tuple)}, "filters"), "Page": objectFields(wireObject{"rows": publicRows}, "rows")})
			client := f.channel()
			good := []string{"normal"}
			bad := map[string]int32{"over-limit": 2}
			switch mode {
			case "link":
				good = append(good, "relative-path", "absolute-path")
				for _, s := range []string{"foreign-path", "foreign-filter", "foreign-host", "false-end"} {
					bad[s] = 1
				}
			case "cursor":
				bad["false-end"] = 1
			case "offset":
				bad["drift"] = 2
				bad["no-progress"] = 1
				bad["wrong-offset"] = 1
			}
			for _, s := range good {
				scenario.Store(s)
				before := reads.Load()
				out := f.invoke(client, id, res, nil, 200)
				if string(out) != `{"rows":[{"id":"7","name":"allowed"}]}` || reads.Load() != before+2 {
					t.Fatalf("%s: unexpected scoped result %s", s, out)
				}
			}
			for s, n := range bad {
				scenario.Store(s)
				before := reads.Load()
				out := f.invoke(client, id, res, nil, 502)
				if reads.Load() != before+n || strings.Contains(string(out), "rows") {
					t.Fatalf("%s: partial result or unexpected dispatch", s)
				}
			}
			before := reads.Load()
			f.invoke(client, id, res, wireObject{key: "elsewhere"}, 400)
			if reads.Load() != before {
				t.Fatal("caller selected continuation")
			}
		})
	}
}

func TestHTTPCommitStatusPriority(t *testing.T) {
	const hash = "0123456789abcdef0123456789abcdef01234567"
	const other = "1123456789abcdef0123456789abcdef01234567"
	var states atomic.Value
	states.Store([]string{})
	var reads atomic.Int32
	f := newWireFixture(t, "bitbucket", func(w http.ResponseWriter, r *http.Request) {
		reads.Add(1)
		if r.URL.Path != "/repositories/team/repo/commit/"+hash+"/statuses" {
			t.Error("unexpected commit")
		}
		values := states.Load().([]string)
		page := r.URL.Query().Get("page")
		body := wireObject{}
		if len(values) > 1 && page == "" {
			body["next"] = "?page=2"
			values = values[:1]
		} else if page == "2" {
			values = values[1:]
		}
		rows := []wireObject{}
		for _, state := range values {
			h := hash
			if state == "foreign" {
				h = other
			}
			rows = append(rows, wireObject{"state": state, "commit": wireObject{"hash": h}})
		}
		body["values"] = rows
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(body)
	})
	res := wireObject{"hash": hash}
	id := "bitbucket.commit.build_state"
	op, p := f.operation("GET", "/repositories/team/repo/commit/{hash}/statuses", id, res)
	bindPath(op, p, "hash")
	q := wireParam("query", "page")
	q["required"] = false
	op["parameters"] = append(op["parameters"].([]any), q)
	str := stringField()
	row := objectFields(wireObject{"state": str, "commit": objectFields(wireObject{"hash": str}, "hash")}, "state", "commit")
	pr := jsonProjection(op, p, objectFields(wireObject{"next": str, "values": arrayOf(row)}, "values"), "Rows", wireObject{"rows": "/values"})
	pr["requireEachEqual"] = []wireObject{{"items": "/values", "field": "/commit/hash", "resource": "/hash"}}
	p["pagination"] = wireObject{"items": "rows", "query": "page", "next": "/next", "maxPages": 2}
	p["aggregate"] = wireObject{"items": "rows", "field": "/state", "order": []string{"FAILED", "INPROGRESS", "STOPPED", "SUCCESSFUL"}, "maskOnUnknown": []string{"SUCCESSFUL"}, "result": "state", "publicSchema": "openapi.json#/components/schemas/State"}
	publicState := objectFields(wireObject{"state": str}, "state")
	f.approve(wireObject{"Rows": objectFields(wireObject{"rows": arrayOf(publicState)}, "rows"), "State": publicState})
	client := f.channel()
	for _, tc := range []struct {
		values []string
		want   string
	}{
		{[]string{}, ""}, {[]string{"SUCCESSFUL"}, "SUCCESSFUL"}, {[]string{"SUCCESSFUL", "UNKNOWN"}, ""},
		{[]string{"SUCCESSFUL", "STOPPED"}, "STOPPED"}, {[]string{"STOPPED", "INPROGRESS"}, "INPROGRESS"},
		{[]string{"INPROGRESS", "FAILED"}, "FAILED"}, {[]string{"UNKNOWN", "STOPPED"}, "STOPPED"},
	} {
		states.Store(tc.values)
		before := reads.Load()
		out := f.invoke(client, id, res, nil, 200)
		count := int32(1)
		if len(tc.values) > 1 {
			count = 2
		}
		if string(out) != fmt.Sprintf(`{"state":"%s"}`, tc.want) || reads.Load() != before+count {
			t.Fatalf("states %v: %s", tc.values, out)
		}
	}
	states.Store([]string{"FAILED", "foreign"})
	f.invoke(client, id, res, nil, 502)
	before := reads.Load()
	f.invoke(client, id, wireObject{"hash": other}, nil, 403)
	if reads.Load() != before {
		t.Fatal("foreign commit dispatched")
	}
}

func TestHTTPPagedDiffstatRedirect(t *testing.T) {
	const start = "/2.0/repositories/team/app/pullrequests/17/diffstat"
	const collection = "/2.0/repositories/team/app/diffstat/111..222"
	var calls atomic.Int32
	f := newWireFixture(t, "bitbucket", func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("Authorization") != "Bearer "+wireBearer || r.Method != "GET" {
			t.Error("incorrect authorization")
		}
		if r.URL.Path == start {
			http.Redirect(w, r, collection+"?path=src", 302)
			return
		}
		if r.URL.Path != collection || r.URL.Query().Get("path") != "src" {
			t.Error("wrong revision or filter")
		}
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Query().Get("page") == "" {
			io.WriteString(w, `{"values":["src/a"],"next":"?page=2&path=src"}`)
		} else {
			io.WriteString(w, `{"values":["src/b"]}`)
		}
	})
	res := wireObject{"pr": "17", "revision": "111..222"}
	id := "bitbucket.pr.diffstat"
	op, p := f.operation("GET", start, id, res)
	q := wireParam("query", "page")
	q["required"] = false
	op["parameters"] = []any{q, wireParam("query", "path")}
	p["bindings"] = wireObject{"query.path": wireObject{"const": "src"}}
	str := stringField()
	rows := arrayOf(str)
	jsonProjection(op, p, objectFields(wireObject{"values": rows, "next": str}, "values"), "Rows", wireObject{"rows": "/values"})
	op["responses"].(wireObject)["302"] = locationResponse()
	p["maxRedirects"] = 1
	p["pagination"] = wireObject{"next": "/next", "query": "page", "items": "rows", "maxPages": 2}
	f.grants[0].RedirectTargets = []httpbroker.RedirectTarget{{URL: f.provider.URL + collection + "?path=src", ConnectionAuth: true}}
	f.approve(wireObject{"Rows": objectFields(wireObject{"rows": rows}, "rows")})
	if out := f.invoke(f.channel(), id, res, nil, 200); string(out) != `{"rows":["src/a","src/b"]}` || calls.Load() != 3 {
		t.Fatal("expected a redirect and two pages on the pinned revision")
	}
}
