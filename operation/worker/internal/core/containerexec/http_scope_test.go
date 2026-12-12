package containerexec

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
)

func TestHTTPJiraLinkScope(t *testing.T) {
	const route = "/rest/api/3/issue/{key}"
	left := wireObject{"key": "QA-1", "project": "QA"}
	right := wireObject{"key": "QA-2", "project": "QA"}
	forward := wireObject{"inward": left, "outward": right, "type": "Blocks"}
	reverse := wireObject{"inward": right, "outward": left, "type": "Blocks"}
	var foreign atomic.Bool
	var writes, reads atomic.Int32
	var actual atomic.Value
	f := newWireFixture(t, "jira", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" {
			reads.Add(1)
			key := strings.TrimPrefix(r.URL.Path, "/rest/api/3/issue/")
			project := "QA"
			if key == "QA-2" && foreign.Load() {
				project = "OPS"
			}
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(wireObject{"key": key, "fields": wireObject{"project": wireObject{"key": project}}})
			return
		}
		if r.Method != "POST" || r.URL.Path != "/rest/api/3/issueLink" {
			t.Error("incorrect mutation")
		}
		data, _ := io.ReadAll(r.Body)
		actual.Store(string(data))
		writes.Add(1)
		w.WriteHeader(201)
	})
	str := stringField()
	ticket := objectFields(wireObject{"key": str, "project": str}, "key", "project")
	op, p := f.operation("GET", route, "jira.checkIssue", left)
	bindPath(op, p, "key")
	p["resourceSchema"] = "openapi.json#/components/schemas/Ticket"
	pr := jsonProjection(op, p, objectFields(wireObject{"key": str, "fields": objectFields(wireObject{"project": objectFields(wireObject{"key": str}, "key")}, "project")}, "key", "fields"), "Public", wireObject{"value": "/key"})
	pr["requireEqual"] = []wireObject{equalField("/key", "/key"), equalField("/fields/project/key", "/project")}
	f.grants = nil
	const id = "jira.issue.link"
	op, p = f.operation("POST", "/rest/api/3/issueLink", id, forward)
	g := f.grants[0]
	g.Resource = reverse
	f.grants = append(f.grants, g)
	key := objectFields(wireObject{"key": str}, "key")
	op["requestBody"] = wireObject{"required": true, "content": content("application/json", objectFields(wireObject{"type": objectFields(wireObject{"name": str}, "name"), "inwardIssue": key, "outwardIssue": key}, "type", "inwardIssue", "outwardIssue"))}
	op["responses"] = wireObject{"201": wireObject{"description": "Created"}}
	p["response"] = wireObject{"201": wireObject{"empty": true}}
	p["bindings"] = wireObject{"body#/type/name": wireObject{"fromResource": "/type"}, "body#/inwardIssue/key": wireObject{"fromResource": "/inward/key"}, "body#/outwardIssue/key": wireObject{"fromResource": "/outward/key"}}
	p["preflight"] = []wireObject{{"operationId": "jira.checkIssue", "resource": "/inward"}, {"operationId": "jira.checkIssue", "resource": "/outward"}}
	f.approve(wireObject{"Resource": objectFields(wireObject{"inward": ticket, "outward": ticket, "type": str}, "inward", "outward", "type"), "Ticket": ticket})
	client := f.channel()
	f.invoke(client, id, wireObject{"inward": left, "outward": wireObject{"key": "OPS-1", "project": "QA"}, "type": "Blocks"}, nil, 403)
	if reads.Load() != 0 || writes.Load() != 0 {
		t.Fatal("foreign resource reached provider")
	}
	foreign.Store(true)
	f.invoke(client, id, forward, nil, 502)
	if reads.Load() != 2 || writes.Load() != 0 {
		t.Fatal("out-of-project target accepted")
	}
	foreign.Store(false)
	for _, r := range []wireObject{forward, reverse} {
		f.invoke(client, id, r, nil, 201)
		want := wireObject{"type": wireObject{"name": "Blocks"}, "inwardIssue": wireObject{"key": r["inward"].(wireObject)["key"]}, "outwardIssue": wireObject{"key": r["outward"].(wireObject)["key"]}}
		if actual.Load() != string(wireJSON(t, want)) {
			t.Fatal("link direction changed")
		}
	}
	if writes.Load() != 2 || reads.Load() != 6 {
		t.Fatal("unexpected reads or writes")
	}
}

func TestHTTPScopedChildrenAndProperty(t *testing.T) {
	const route = "/wiki/api/v2/pages/{id}"
	const children = "confluence.page.children"
	const property = "confluence.content.property.get"
	const comment = "confluence.comment.create_inline"
	var scenario atomic.Value
	scenario.Store("")
	var lastCalls atomic.Int32
	f := newWireFixture(t, "confluence", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/wiki/api/v2/pages/10", "/wiki/api/v2/pages/11":
			id := strings.TrimPrefix(r.URL.Path, "/wiki/api/v2/pages/")
			space := "ENG"
			parent := "10"
			if id == "10" {
				parent = "1"
			}
			if scenario.Load() == "other-space" && id == "11" || scenario.Load() == "parent-moved" && id == "10" {
				space = "OPS"
			}
			if scenario.Load() == "child-moved" && id == "11" {
				parent = "22"
			}
			text := "<p>Release approved</p>"
			version := 7
			if scenario.Load() == "anchor-lost" {
				text = "<p>Other text</p>"
			}
			if scenario.Load() == "duplicate" {
				text = "<p>Release Release</p>"
			}
			if scenario.Load() == "markup" {
				text = "<p><b>Release</b></p>"
			}
			if scenario.Load() == "stale" {
				version = 8
			}
			json.NewEncoder(w).Encode(wireObject{"id": id, "spaceId": space, "parentId": parent, "version": wireObject{"number": version}, "body": wireObject{"storage": wireObject{"value": text}}})
		case "/wiki/api/v2/pages/10/direct-children":
			lastCalls.Add(1)
			io.WriteString(w, `{"results":[{"id":"91","title":"foreign"},{"id":"11","title":"approved"}]}`)
		case "/wiki/api/v2/pages/10/properties":
			lastCalls.Add(1)
			if r.URL.Query().Get("key") != "settings" {
				t.Error("wrong property query")
			}
			if scenario.Load() == "wrong-key" {
				io.WriteString(w, `{"results":[{"key":"private","value":{"enabled":true}}]}`)
				return
			}
			io.WriteString(w, `{"results":[{"key":"settings","value":{"enabled":true,"ownerNote":"private"}}]}`)
		case "/wiki/api/v2/inline-comments":
			data, _ := io.ReadAll(r.Body)
			if strings.ReplaceAll(strings.ReplaceAll(string(data), `\u003c`, "<"), `\u003e`, ">") != `{"body":{"representation":"storage","value":"<p>Reviewed</p>"},"inlineCommentProperties":{"textSelection":"Release","textSelectionMatchCount":1,"textSelectionMatchIndex":0},"pageId":"10"}` {
				t.Error("unbound selection")
			}
			lastCalls.Add(1)
			io.WriteString(w, `{"value":"comment-1"}`)
		default:
			t.Error("unexpected route")
		}
	})
	str := stringField()
	page := objectFields(wireObject{"id": str, "space": str, "parent": str, "anchor": str}, "id", "space", "parent")
	parent := wireObject{"id": "10", "space": "ENG", "parent": "1", "anchor": "Release"}
	child := wireObject{"id": "11", "space": "ENG", "parent": "10"}
	resource := wireObject{"page": parent, "children": []any{child}, "key": "settings", "version": 7}
	op, p := f.operation("GET", route, "confluence.scope", parent)
	bindPath(op, p, "id")
	p["resourceSchema"] = "openapi.json#/components/schemas/Page"
	number := wireObject{"type": "integer", "minimum": 1}
	properties := wireObject{"id": str, "spaceId": str, "parentId": str, "version": objectFields(wireObject{"number": number}, "number"), "body": objectFields(wireObject{"storage": objectFields(wireObject{"value": str}, "value")}, "storage")}
	source := objectFields(properties, "id", "spaceId", "parentId", "version", "body")
	pr := jsonProjection(op, p, source, "PageVersion", wireObject{"value": "/version/number"})
	pr["requireEqual"] = []wireObject{equalField("/id", "/id"), equalField("/spaceId", "/space"), equalField("/parentId", "/parent")}
	f.grants = nil
	op, p = f.operation("GET", route+"/direct-children", children, resource)
	op["parameters"] = []any{wireParam("path", "id")}
	p["bindings"] = wireObject{"path.id": wireObject{"fromResource": "/page/id"}}
	childRow := objectFields(wireObject{"id": str, "title": str}, "id", "title")
	pr = jsonProjection(op, p, objectFields(wireObject{"results": arrayOf(childRow)}, "results"), "Children", wireObject{"children": "/results"})
	pr["filterRows"] = wireObject{"children": wireObject{"allow": "/children", "fields": wireObject{"/id": "/id"}}}
	p["preflight"] = []wireObject{{"operationId": "confluence.scope", "resource": "/page"}, {"operationId": "confluence.scope", "eachResource": "/children"}}
	op, p = f.operation("GET", route+"/properties", property, resource)
	op["parameters"] = []any{wireParam("path", "id"), wireParam("query", "key")}
	p["bindings"] = wireObject{"path.id": wireObject{"fromResource": "/page/id"}, "query.key": wireObject{"fromResource": "/key"}}
	val := objectFields(wireObject{"enabled": wireObject{"type": "boolean"}}, "enabled")
	rawValue := objectFields(wireObject{"enabled": wireObject{"type": "boolean"}}, "enabled")
	rawValue["additionalProperties"] = true
	row := objectFields(wireObject{"key": wireObject{"const": "settings"}, "value": rawValue}, "key", "value")
	pr = jsonProjection(op, p, objectFields(wireObject{"results": arrayOf(row)}, "results"), "Property", wireObject{"value": "/results/0/value"})
	p["preflight"] = []wireObject{{"operationId": "confluence.scope", "resource": "/page"}}
	op, p = f.operation("POST", "/wiki/api/v2/inline-comments", comment, resource)
	op["requestBody"] = wireObject{"required": true, "content": content("application/json", objectFields(wireObject{"body": objectFields(wireObject{"representation": str, "value": str}, "representation", "value"), "pageId": str, "inlineCommentProperties": objectFields(wireObject{"textSelection": str, "textSelectionMatchCount": wireObject{"const": 1}, "textSelectionMatchIndex": wireObject{"const": 0}}, "textSelection", "textSelectionMatchCount", "textSelectionMatchIndex")}, "pageId", "inlineCommentProperties"))}
	p["bindings"] = wireObject{"body#/body": wireObject{"const": wireObject{"representation": "storage", "value": "<p>Reviewed</p>"}}, "body#/pageId": wireObject{"fromResource": "/page/id"}, "body#/inlineCommentProperties/textSelection": wireObject{"fromResource": "/page/anchor"}, "body#/inlineCommentProperties/textSelectionMatchCount": wireObject{"const": 1}, "body#/inlineCommentProperties/textSelectionMatchIndex": wireObject{"const": 0}}
	// The read below is private, on an explicitly declared page. A query binding
	// requests storage so the literal selection is checked on this representation.
	opRead, readPolicy := f.operation("GET", "/wiki/api/v2/pages/10", "confluence.anchor", parent)
	f.grants = f.grants[:len(f.grants)-1]
	readPolicy["resourceSchema"] = "openapi.json#/components/schemas/Page"
	opRead["parameters"] = []any{wireParam("query", "body-format")}
	readPolicy["bindings"] = wireObject{"query.body-format": wireObject{"const": "storage"}}
	check := jsonProjection(opRead, readPolicy, source, "PageVersion", wireObject{"value": "/version/number"})
	check["requireEqual"] = []wireObject{equalField("/id", "/id"), equalField("/spaceId", "/space")}
	check["requireText"] = []wireObject{{"body": "/body/storage/value", "resource": "/anchor", "format": "storageParagraph"}}
	p["preflight"] = []wireObject{{"operationId": "confluence.anchor", "resource": "/page", "version": equalField("/value", "/version")}}
	f.approve(wireObject{"Resource": objectFields(wireObject{"page": page, "children": arrayOf(page), "version": number, "key": wireObject{"const": "settings"}}, "page", "children", "key", "version"), "Page": page, "PageVersion": objectFields(wireObject{"value": number}, "value"), "Property": objectFields(wireObject{"value": val}, "value"), "Children": objectFields(wireObject{"children": arrayOf(childRow)}, "children")})
	client := f.channel()
	if got := f.invoke(client, children, resource, nil, 200); string(got) != `{"children":[{"id":"11","title":"approved"}]}` {
		t.Fatal("foreign child in result")
	}
	for _, test := range []struct {
		op, mode string
		status   int
	}{{children, "other-space", 502}, {children, "child-moved", 502}, {children, "parent-moved", 502}, {property, "parent-moved", 502}, {comment, "anchor-lost", 412}, {comment, "duplicate", 412}, {comment, "markup", 412}, {comment, "stale", 412}} {
		scenario.Store(test.mode)
		before := lastCalls.Load()
		f.invoke(client, test.op, resource, nil, test.status)
		if lastCalls.Load() != before {
			t.Fatal("unverified operation sent", test)
		}
	}
	scenario.Store("normal")
	if out := f.invoke(client, property, resource, nil, 200); string(out) != `{"value":{"enabled":true}}` {
		t.Fatal("private property value")
	}
	scenario.Store("wrong-key")
	f.invoke(client, property, resource, nil, 502)
	scenario.Store("normal")
	f.invoke(client, comment, resource, nil, 200)
}

func TestHTTPMultipleMemberships(t *testing.T) {
	const id = "tasks.memberships"
	res := wireObject{"allow": []any{wireObject{"workspace": "w1", "project": "p1", "section": "a"}, wireObject{"workspace": "w2", "project": "p2", "section": "b"}}}
	f := newWireFixture(t, "tasks", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"data":[{"id":"1","workspace":"w1","memberships":[{"project":"p2","section":"b"},{"project":"p1","section":"a"}]},{"id":"2","workspace":"w2","memberships":[{"project":"p1","section":"a"}]},{"id":"3","workspace":"w1","memberships":[{"project":"p1","section":"b"}]}]}`)
	})
	str := stringField()
	member := objectFields(wireObject{"project": str, "section": str}, "project", "section")
	row := objectFields(wireObject{"id": str, "workspace": str, "memberships": arrayOf(member)}, "id", "workspace", "memberships")
	op, p := f.operation("GET", "/tasks", id, res)
	pr := jsonProjection(op, p, objectFields(wireObject{"data": arrayOf(row)}, "data"), "Rows", wireObject{"rows": "/data"})
	pr["filterRows"] = wireObject{"rows": wireObject{"allow": "/allow", "fields": wireObject{"/workspace": "/workspace"}, "members": "/memberships", "memberFields": wireObject{"/project": "/project", "/section": "/section"}}}
	tuple := objectFields(wireObject{"workspace": str, "project": str, "section": str}, "workspace", "project", "section")
	public := objectFields(wireObject{"id": str, "memberships": arrayOf(member)}, "id", "memberships")
	f.approve(wireObject{"Rows": objectFields(wireObject{"rows": arrayOf(public)}, "rows"), "Resource": objectFields(wireObject{"allow": arrayOf(tuple)}, "allow")})
	out := f.invoke(f.channel(), id, res, nil, 200)
	if string(out) != `{"rows":[{"id":"1","memberships":[{"project":"p1","section":"a"}]}]}` {
		t.Fatal("mixed tuples or unrelated memberships released", string(out))
	}
}

func TestHTTPNestedDescription(t *testing.T) {
	const id = "jira.issue.description"
	const link = "https://docs.example.com/guide"
	var href atomic.Value
	href.Store(link)
	f := newWireFixture(t, "jira", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		mark := wireObject{"type": "link", "attrs": wireObject{"href": href.Load(), "owner": "private"}}
		text := wireObject{"type": "text", "text": "guide", "marks": []wireObject{mark}, "providerMeta": "private"}
		doc := wireObject{"type": "doc", "version": 1, "content": []wireObject{{"type": "paragraph", "content": []wireObject{text}}}}
		json.NewEncoder(w).Encode(wireObject{"key": "QA-1", "fields": wireObject{"description": doc}})
	})
	str := stringField()
	mark := objectFields(wireObject{"type": wireObject{"const": "link"}, "attrs": objectFields(wireObject{"href": wireObject{"enum": []string{link}}}, "href")}, "type", "attrs")
	node := objectFields(wireObject{"type": wireObject{"enum": []string{"doc", "paragraph", "text"}}, "version": wireObject{"const": 1}, "content": arrayOf(wireObject{"$ref": "#/components/schemas/Node"}), "text": str, "marks": arrayOf(mark)}, "type")
	node["allOf"] = []wireObject{
		{"if": wireObject{"properties": wireObject{"type": wireObject{"const": "doc"}}}, "then": wireObject{"required": []string{"version", "content"}}},
		{"if": wireObject{"properties": wireObject{"type": wireObject{"const": "text"}}}, "then": wireObject{"required": []string{"text"}}},
	}
	op, p := f.operation("GET", "/rest/api/3/issue/{key}", id, wireObject{"key": "QA-1"})
	bindPath(op, p, "key")
	source := objectFields(wireObject{"key": str, "fields": objectFields(wireObject{"description": wireObject{"type": "object"}}, "description")}, "key", "fields")
	pr := jsonProjection(op, p, source, "Description", wireObject{"description": "/fields/description"})
	pr["requireEqual"] = []wireObject{equalField("/key", "/key")}
	f.approve(wireObject{"Node": node, "Description": objectFields(wireObject{"description": wireObject{"$ref": "#/components/schemas/Node"}}, "description")})
	client := f.channel()
	res := wireObject{"key": "QA-1"}
	out := f.invoke(client, id, res, nil, 200)
	if strings.Contains(string(out), "private") || !strings.Contains(string(out), link) {
		t.Fatal("incorrect nested ADF projection")
	}
	href.Store("https://other.example.com/guide")
	f.invoke(client, id, res, nil, 502)
}

func TestHTTPJiraProjectAssociations(t *testing.T) {
	const boards = "jira.board.list"
	const priorities = "jira.priority.search"
	var mode atomic.Value
	mode.Store("")
	var lists atomic.Int32
	f := newWireFixture(t, "jira", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/rest/agile/1.0/board/4/configuration":
			filter := "7"
			if mode.Load() == "reassigned" {
				filter = "99"
			}
			json.NewEncoder(w).Encode(wireObject{"id": 4, "filter": wireObject{"id": filter}})
		case "/rest/api/3/filter/7":
			jql := "project = QA"
			if mode.Load() == "broadened" {
				jql = "project = QA OR assignee = currentUser()"
			}
			json.NewEncoder(w).Encode(wireObject{"id": "7", "jql": jql})
		case "/rest/agile/1.0/board":
			lists.Add(1)
			if r.URL.Query().Get("projectKeyOrId") != "QA" {
				t.Error("board query lost its project")
			}
			io.WriteString(w, `{"values":[{"id":4,"location":{"projectKey":"QA"}},{"id":8,"location":{"projectKey":"OPS"}}]}`)
		case "/rest/api/3/priorityscheme/3/projects":
			project := "QA"
			if mode.Load() == "other-scheme" {
				project = "OPS"
			}
			json.NewEncoder(w).Encode(wireObject{"values": []wireObject{{"key": project}}, "isLast": true})
		case "/rest/api/3/priorityscheme/3/priorities":
			lists.Add(1)
			if r.URL.Query().Get("startAt") == "0" {
				io.WriteString(w, `{"startAt":0,"total":2,"values":[{"id":"1","name":"High"}]}`)
			} else {
				io.WriteString(w, `{"startAt":1,"total":2,"values":[{"id":"2","name":"Low"}]}`)
			}
		default:
			t.Error("unexpected association route", r.URL.Path)
		}
	})
	str := stringField()
	num := wireObject{"type": "integer"}
	board := objectFields(wireObject{"board": num, "project": str, "filter": str, "jql": wireObject{"const": "project = QA"}}, "board", "project", "filter", "jql")
	res := wireObject{"project": "QA", "boards": []any{wireObject{"board": 4, "project": "QA", "filter": "7", "jql": "project = QA"}}, "priorityScheme": "3", "projects": []any{"QA"}}
	op, p := f.operation("GET", "/rest/agile/1.0/board/{board}/configuration", "jira.checkBoard", res)
	bindPath(op, p, "board")
	op["parameters"].([]any)[0].(wireObject)["schema"] = num
	p["resourceSchema"] = "openapi.json#/components/schemas/BoardGrant"
	pr := jsonProjection(op, p, objectFields(wireObject{"id": num, "filter": objectFields(wireObject{"id": str}, "id")}, "id", "filter"), "Public", wireObject{"value": "/filter/id"})
	pr["requireEqual"] = []wireObject{equalField("/id", "/board"), equalField("/filter/id", "/filter")}
	op, p = f.operation("GET", "/rest/api/3/filter/{filter}", "jira.checkFilter", res)
	bindPath(op, p, "filter")
	p["resourceSchema"] = "openapi.json#/components/schemas/BoardGrant"
	pr = jsonProjection(op, p, objectFields(wireObject{"id": str, "jql": str}, "id", "jql"), "Public", wireObject{"value": "/id"})
	pr["requireEqual"] = []wireObject{equalField("/id", "/filter"), equalField("/jql", "/jql")}
	op, p = f.operation("GET", "/rest/api/3/priorityscheme/{priorityScheme}/projects", "jira.checkScheme", res)
	bindPath(op, p, "priorityScheme")
	project := objectFields(wireObject{"key": str}, "key")
	pr = jsonProjection(op, p, objectFields(wireObject{"values": arrayOf(project), "isLast": wireObject{"const": true}}, "values", "isLast"), "Projects", wireObject{"projects": "/values"})
	pr["filterRows"] = wireObject{"projects": wireObject{"allow": "/projects", "fields": wireObject{"/key": ""}}}
	f.grants = nil
	op, p = f.operation("GET", "/rest/agile/1.0/board", boards, res)
	op["parameters"] = []any{wireParam("query", "projectKeyOrId")}
	p["bindings"] = wireObject{"query.projectKeyOrId": wireObject{"fromResource": "/project"}}
	p["preflight"] = []wireObject{{"operationId": "jira.checkBoard", "eachResource": "/boards"}, {"operationId": "jira.checkFilter", "eachResource": "/boards"}}
	info := objectFields(wireObject{"id": num, "location": objectFields(wireObject{"projectKey": str}, "projectKey")}, "id", "location")
	pr = jsonProjection(op, p, objectFields(wireObject{"values": arrayOf(info)}, "values"), "Boards", wireObject{"boards": "/values"})
	pr["filterRows"] = wireObject{"boards": wireObject{"allow": "/boards", "fields": wireObject{"/id": "/board", "/location/projectKey": "/project"}}}
	op, p = f.operation("GET", "/rest/api/3/priorityscheme/{priorityScheme}/priorities", priorities, res)
	bindPath(op, p, "priorityScheme")
	q := wireParam("query", "startAt")
	q["schema"] = num
	op["parameters"] = append(op["parameters"].([]any), q)
	row := objectFields(wireObject{"id": str, "name": str}, "id", "name")
	jsonProjection(op, p, objectFields(wireObject{"values": arrayOf(row), "startAt": num, "total": num}, "values", "startAt", "total"), "Priorities", wireObject{"priorities": "/values"})
	p["preflight"] = []wireObject{{"operationId": "jira.checkScheme"}}
	p["pagination"] = wireObject{"mode": "offset", "query": "startAt", "offset": "/startAt", "total": "/total", "items": "priorities", "maxPages": 2}
	projectRows := arrayOf(project)
	projectRows["minItems"] = 1
	f.approve(wireObject{"BoardGrant": board, "Resource": objectFields(wireObject{"project": wireObject{"const": "QA"}, "priorityScheme": str, "projects": arrayOf(wireObject{"const": "QA"}), "boards": arrayOf(board)}, "project", "priorityScheme", "projects", "boards"),
		"Projects": objectFields(wireObject{"projects": projectRows}, "projects"), "Boards": objectFields(wireObject{"boards": arrayOf(objectFields(wireObject{"id": num}, "id"))}, "boards"),
		"Priorities": objectFields(wireObject{"priorities": arrayOf(row)}, "priorities")})
	client := f.channel()
	if out := f.invoke(client, boards, res, nil, 200); string(out) != `{"boards":[{"id":4}]}` {
		t.Fatal("foreign board")
	}
	if out := f.invoke(client, priorities, res, nil, 200); string(out) != `{"priorities":[{"id":"1","name":"High"},{"id":"2","name":"Low"}]}` {
		t.Fatal("incomplete priorities")
	}
	for _, tc := range []struct{ id, mode string }{{boards, "reassigned"}, {boards, "broadened"}, {priorities, "other-scheme"}} {
		mode.Store(tc.mode)
		before := lists.Load()
		f.invoke(client, tc.id, res, nil, 502)
		if lists.Load() != before {
			t.Fatal("unchecked list dispatched")
		}
	}
}

func TestHTTPJiraLinkList(t *testing.T) {
	str := stringField()
	issue := objectFields(wireObject{"key": str}, "key")
	kind := objectFields(wireObject{"id": str}, "id")
	link := objectFields(wireObject{"inwardIssue": issue, "outwardIssue": issue, "type": kind}, "type")
	link["oneOf"] = []wireObject{{"required": []string{"inwardIssue"}}, {"required": []string{"outwardIssue"}}}
	res := wireObject{"key": "QA-1", "links": []any{wireObject{"in": "QA-2", "type": "1"}, wireObject{"out": "QA-3", "type": "2"}}}
	f := newWireFixture(t, "jira", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"key":"QA-1","fields":{"issuelinks":[{"type":{"id":"1"},"inwardIssue":{"key":"QA-2"}},{"type":{"id":"2"},"outwardIssue":{"key":"QA-3"}},{"type":{"id":"1"},"outwardIssue":{"key":"QA-2"}},{"type":{"id":"2"},"outwardIssue":{"key":"OPS-2"}}]}}`)
	})
	op, p := f.operation("GET", "/rest/api/3/issue/{key}", "jira.issue.links", res)
	bindPath(op, p, "key")
	provider := objectFields(wireObject{"key": str, "fields": objectFields(wireObject{"issuelinks": arrayOf(link)}, "issuelinks")}, "key", "fields")
	pr := jsonProjection(op, p, provider, "Links", wireObject{"links": "/fields/issuelinks"})
	pr["requireEqual"] = []wireObject{equalField("/key", "/key")}
	pr["filterRows"] = wireObject{"links": wireObject{"allow": "/links", "fields": wireObject{"/inwardIssue/key": "/in", "/outwardIssue/key": "/out", "/type/id": "/type"}}}
	tuple := objectFields(wireObject{"in": str, "out": str, "type": str}, "type")
	tuple["oneOf"] = []wireObject{{"required": []string{"in"}}, {"required": []string{"out"}}}
	f.approve(wireObject{"Resource": objectFields(wireObject{"key": str, "links": arrayOf(tuple)}, "key", "links"), "Links": objectFields(wireObject{"links": arrayOf(link)}, "links")})
	out := f.invoke(f.channel(), "jira.issue.links", res, nil, 200)
	if string(out) != `{"links":[{"inwardIssue":{"key":"QA-2"},"type":{"id":"1"}},{"outwardIssue":{"key":"QA-3"},"type":{"id":"2"}}]}` {
		t.Fatal("unexpected direction, type or issue in projection")
	}
}
