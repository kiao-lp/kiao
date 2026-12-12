package httpbroker

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"kiao/worker/internal/core/credentials"
)

const witnessSecret = "private-fixture-secret"
const jiraEnvelope = `{"integration":"jira","operation":"jira.issue.get","resource":{"type":"issue","key":"ABC-1"},"parameters":{}}`
const issueResponse = `{"key":"ABC-1","fields":{"summary":"Export CSV","status":{"name":"Terminé","private":"hidden"},"description":"private-fixture-secret"}}`
const issueProjection = `{"key":"ABC-1","status":"Terminé","summary":"Export CSV"}`

type trial struct {
	*Broker
	g       Grant
	c       Connection
	service *httptest.Server
	session *Session
	calls   atomic.Int32
	active  atomic.Bool
	logs    bytes.Buffer
}

func newTrial(t *testing.T, service string, handler http.HandlerFunc, edit func(string, *Connection), grantEdits ...func(*Grant)) *trial {
	t.Helper()
	f := &trial{}
	f.service = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Set-Cookie", witnessSecret)
		handler(w, r)
	}))
	t.Cleanup(f.service.Close)
	store, err := credentials.Open(t.TempDir(), filepath.Join(t.TempDir(), "account"), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	reg, err := OpenRegistry(store.Location())
	if err != nil {
		t.Fatal(err)
	}
	f.Broker = &Broker{Registry: reg, Store: store, Transport: f.service.Client().Transport, Log: slog.New(slog.NewJSONHandler(&f.logs, nil))}
	repo, commit := fixture(t, service)
	f.c = Connection{BaseURL: f.service.URL, Type: "atlassian-jira", AuthScheme: "jiraBasic", Mode: "basic", User: "reader", Secret: witnessSecret}
	f.g = Grant{OperationID: "jira.issue.get", Resource: map[string]any{"type": "issue", "key": "ABC-1"}, Connection: "test-reader"}
	if service == "asana" {
		f.c.Type, f.c.AuthScheme, f.c.Mode, f.c.User = "asana", "asanaBearer", "bearer", ""
		f.g.OperationID, f.g.Resource = "asana.task.get", map[string]any{"type": "task", "gid": "12001"}
	}
	if edit != nil {
		edit(repo, &f.c)
		commit = commitFiles(t, repo)
	}
	rec, err := reg.Import(repo, commit)
	if err != nil {
		t.Fatal(err)
	}
	f.g.Approval = rec.Revision
	if _, err = reg.Approve(rec.Revision); err != nil {
		t.Fatal(err)
	}
	f.save(t, f.g.Connection, f.c)
	for _, editGrant := range grantEdits {
		editGrant(&f.g)
	}
	f.active.Store(true)
	f.open(t)
	return f
}

func (f *trial) save(t *testing.T, name string, c Connection) {
	t.Helper()
	b, _ := json.Marshal(c)
	if err := ConfigureConnection(f.Store, name, bytes.NewReader(b)); err != nil {
		t.Fatal(err)
	}
}

func (f *trial) open(t *testing.T) {
	t.Helper()
	var err error
	f.session, err = f.Open([]Grant{f.g}, f.active.Load)
	if err != nil {
		t.Fatal(err)
	}
}

func invoke(s *Session, raw string, headers map[string]string) (int, string, http.Header) {
	req := httptest.NewRequest("POST", Endpoint, strings.NewReader(raw))
	req.Host = "localhost"
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, req)
	return w.Code, w.Body.String(), w.Header()
}

func expectCall(t *testing.T, s *Session, raw string, want int, body string) {
	t.Helper()
	status, got, h := invoke(s, raw, nil)
	if status != want || body != "" && got != body || h.Get("Set-Cookie") != "" || strings.Contains(got, witnessSecret) {
		t.Fatalf("status %d, expected %d with public body: %v", status, want, body == got)
	}
}

func TestApprovedJiraAndDeniedCalls(t *testing.T) {
	var mode atomic.Int32
	f := newTrial(t, "jira", func(w http.ResponseWriter, r *http.Request) {
		user, secret, ok := r.BasicAuth()
		if !ok || user != "reader" || secret != witnessSecret || r.Method != "GET" || r.URL.Path != "/rest/api/3/issue/ABC-1" || r.URL.RawQuery != "fields=summary%2Cstatus" {
			t.Error("unexpected provider request")
		}
		switch mode.Load() {
		case 1:
			io.WriteString(w, strings.Replace(issueResponse, "ABC-1", "OTHER-9", 1))
		case 2:
			http.Redirect(w, r, "https://unadmitted.invalid/elsewhere", http.StatusFound)
		case 3:
			io.WriteString(w, strings.Replace(issueResponse, "Export CSV", witnessSecret, 1))
		case 4:
			io.WriteString(w, strings.Repeat("x", maxResponse+1))
		case 5:
			w.WriteHeader(503)
			io.WriteString(w, witnessSecret)
		case 6:
			w.WriteHeader(http.StatusPreconditionFailed)
			io.WriteString(w, witnessSecret)
		default:
			io.WriteString(w, issueResponse)
		}
	}, nil)
	expectCall(t, f.session, jiraEnvelope, 200, issueProjection)
	for _, tc := range []struct {
		raw    string
		status int
	}{
		{strings.Replace(jiraEnvelope, "ABC-1", "OTHER-9", 1), 403},
		{strings.Replace(jiraEnvelope, "jira.issue.get", "jira.issue.edit", 1), 403},
		{strings.Replace(jiraEnvelope, `"parameters":{}`, `"parameters":{"foo":1}`, 1), 400},
		{strings.Replace(jiraEnvelope, `"parameters":{}`, `"parameters":{},"connection":"elsewhere"`, 1), 400},
		{strings.Replace(jiraEnvelope, `"parameters":{}`, `"parameters":{},"url":"https://unadmitted.invalid"`, 1), 400},
		{strings.Replace(jiraEnvelope, `"parameters":{}`, `"parameters":{"Authorization":"test"}`, 1), 400},
		{strings.Replace(jiraEnvelope, `"parameters":{}`, `"parameters":{},"parameters":{}`, 1), 400},
		{strings.Repeat("x", maxRequest+1), 400},
	} {
		expectCall(t, f.session, tc.raw, tc.status, "")
	}
	status, _, _ := invoke(f.session, jiraEnvelope, map[string]string{"Authorization": "Bearer supplied"})
	if status != 400 || f.calls.Load() != 1 {
		t.Fatal("unauthorized dispatch")
	}
	changed := f.c
	changed.BaseURL = "https://unadmitted.invalid"
	b, _ := json.Marshal(changed)
	if ConfigureConnection(f.Store, f.g.Connection, bytes.NewReader(b)) == nil {
		t.Fatal("rebound named origin")
	}
	for i := 1; i <= 5; i++ {
		mode.Store(int32(i))
		expectCall(t, f.session, jiraEnvelope, 502, `{"code":"upstream_failed","status":502}`)
	}
	mode.Store(6)
	expectCall(t, f.session, jiraEnvelope, 412, `{"code":"precondition_failed","status":412}`)
	calls := f.calls.Load()
	f.active.Store(false)
	expectCall(t, f.session, jiraEnvelope, 403, "")
	f.active.Store(true)
	if err := ConfigureConnection(f.Store, f.g.Connection, nil); err != nil {
		t.Fatal(err)
	}
	expectCall(t, f.session, jiraEnvelope, 403, "")
	f.save(t, f.g.Connection, f.c)
	if _, err := f.Registry.Revoke(f.g.Approval); err != nil {
		t.Fatal(err)
	}
	expectCall(t, f.session, jiraEnvelope, 403, "")
	if f.calls.Load() != calls || strings.Contains(f.logs.String(), witnessSecret) || f.logs.Len() == 0 {
		t.Fatal("revocation or audit confidentiality")
	}
}

func jsonDoc(t *testing.T, file string) map[string]any {
	t.Helper()
	var doc map[string]any
	if json.Unmarshal(read(t, file), &doc) != nil {
		t.Fatal("invalid fixture")
	}
	return doc
}

func saveDoc(t *testing.T, file string, doc any) {
	t.Helper()
	b, e := json.Marshal(doc)
	if e != nil {
		t.Fatal(e)
	}
	write(t, file, b)
}

func objectAt(doc map[string]any, ptr string) map[string]any {
	value, _ := at(doc, ptr)
	return value.(map[string]any)
}

func TestBoundReferencesInMutation(t *testing.T) {
	f := newTrial(t, "jira", func(w http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		if r.Method != "PATCH" || string(data) != `{"target":{"project":"ABC"}}` || r.URL.Query().Get("related") != "ABC-2" ||
			strings.Join(r.URL.Query()["label"], "|") != "a,b|two words" {
			t.Error("unexpected mutation")
		}
		io.WriteString(w, issueResponse)
	}, func(repo string, c *Connection) {
		file := filepath.Join(repo, "openapi.json")
		doc := jsonDoc(t, file)
		item := objectAt(doc, "/paths/~1rest~1api~13~1issue~1{issueKey}")
		op := item["get"].(map[string]any)
		delete(item, "get")
		item["patch"] = op
		op["parameters"] = append(op["parameters"].([]any), map[string]any{"name": "related", "in": "query", "required": true, "schema": map[string]any{"type": "string"}})
		op["parameters"] = append(op["parameters"].([]any), map[string]any{"name": "label", "in": "query", "schema": map[string]any{"type": "array", "items": map[string]any{"type": "string"}}})
		var body any
		json.Unmarshal([]byte(`{"required":true,"content":{"application/json":{"schema":{"type":"object","required":["target"],"additionalProperties":false,"properties":{"target":{"type":"object","required":["project"],"additionalProperties":false,"properties":{"project":{"type":"string"}}}}}}}}`), &body)
		op["requestBody"] = body
		saveDoc(t, file, doc)
		file = filepath.Join(repo, manifestFile)
		doc = jsonDoc(t, file)
		bind := objectAt(doc, "/operations/jira.issue.get/bindings")
		bind["query.related"] = map[string]any{"fromParameters": "/related/0"}
		bind["query.label"] = map[string]any{"fromParameters": "/labels"}
		bind["body#/target"] = map[string]any{"fromParameters": "/target"}
		saveDoc(t, file, doc)
	})
	f.g.ParameterValues = map[string][]any{"/related/0": {"ABC-2"}, "/labels": {[]any{"a,b", "two words"}}, "/target": {map[string]any{"project": "ABC"}}}
	f.open(t)
	raw := strings.Replace(jiraEnvelope, `"parameters":{}`, `"parameters":{"related":["ABC-2"],"labels":["a,b","two words"],"target":{"project":"ABC"}}`, 1)
	expectCall(t, f.session, raw, 200, issueProjection)
	for _, bad := range []string{strings.Replace(raw, "ABC-2", "OTHER-9", 1), strings.Replace(raw, `"project":"ABC"`, `"project":"FOREIGN"`, 1)} {
		expectCall(t, f.session, bad, 403, "")
	}
	expectCall(t, f.session, strings.Replace(raw, `["ABC-2"]`, `["ABC-2","OTHER-9"]`, 1), 400, "")
	if f.calls.Load() != 1 {
		t.Fatal("out-of-grant reference reached mutation")
	}
}

func TestAsanaBearerProjection(t *testing.T) {
	f := newTrial(t, "asana", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+witnessSecret || r.URL.Path != "/api/1.0/tasks/12001" {
			t.Error("incorrect Asana request")
		}
		io.WriteString(w, `{"data":{"gid":"12001","name":"Task","completed":false,"private":"private-fixture-secret"}}`)
	}, nil)
	expectCall(t, f.session, `{"integration":"asana","operation":"asana.task.get","resource":{"type":"task","gid":"12001"},"parameters":{}}`, 200, `{"completed":false,"gid":"12001","name":"Task"}`)
}

func TestDeclaredTokenExchanges(t *testing.T) {
	for _, mode := range []string{"xray", "graph"} {
		t.Run(mode, func(t *testing.T) {
			var exchanges atomic.Int32
			var business atomic.Int32
			var reflectValue atomic.Int32
			var issued atomic.Value
			var expire, revoke atomic.Bool
			var f *trial
			f = newTrial(t, "jira", func(w http.ResponseWriter, r *http.Request) {
				if r.Method == "POST" {
					exchanges.Add(1)
					if r.Header.Get("Authorization") != "" {
						t.Error("unexpected token endpoint authorization header")
					}
					switch mode {
					case "graph":
						r.ParseForm()
						if r.PostForm.Get("client_id") != "reader" || r.PostForm.Get("client_secret") != witnessSecret || r.PostForm.Get("grant_type") != "client_credentials" || r.PostForm.Get("scope") != f.service.URL+"/.default" {
							t.Error("incorrect Graph exchange")
						}
						seconds := 30
						if expire.Load() {
							seconds = 0
						}
						fmt.Fprintf(w, `{"access_token":"access-fixture","expires_in":%d,"token_type":"Bearer"}`, seconds)
					case "xray":
						var pair map[string]string
						json.NewDecoder(r.Body).Decode(&pair)
						if pair["client_id"] != "reader" || pair["client_secret"] != witnessSecret {
							t.Error("incorrect Xray exchange")
						}
						when := time.Now().Add(time.Minute)
						if expire.Load() {
							when = time.Now().Add(-time.Second)
						}
						payload := base64.RawURLEncoding.EncodeToString([]byte(fmt.Sprintf(`{"exp":%d}`, when.Unix())))
						json.NewEncoder(w).Encode("eyJhbGciOiJSUzI1NiJ9." + payload + ".fixture")
					}
					if revoke.Load() {
						if err := ConfigureConnection(f.Store, f.g.Connection, nil); err != nil {
							t.Error(err)
						}
					}
					return
				}
				business.Add(1)
				if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") || strings.Contains(r.Header.Get("Authorization"), witnessSecret) {
					t.Error("incorrect service authorization")
				}
				bearer := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
				issued.Store(bearer)
				switch reflectValue.Load() {
				case 1, 2, 3:
					values := []string{f.c.User, f.c.Secret, bearer}
					io.WriteString(w, strings.Replace(issueResponse, "Export CSV", "prefix "+values[reflectValue.Load()-1]+" suffix", 1))
				case 4:
					w.WriteHeader(503)
					fmt.Fprint(w, f.c.User, f.c.Secret, bearer)
				default:
					io.WriteString(w, issueResponse)
				}
			}, func(repo string, c *Connection) {
				c.Mode = mode
				file := filepath.Join(repo, "openapi.json")
				doc := jsonDoc(t, file)
				scheme := objectAt(doc, "/components/securitySchemes/jiraBasic")
				if mode == "xray" {
					scheme["scheme"] = "bearer"
					c.TokenURL = c.BaseURL + "/api/v2/authenticate"
				} else {
					c.TokenURL = c.BaseURL + "/tenant/oauth2/v2.0/token"
					delete(scheme, "scheme")
					scheme["type"] = "oauth2"
					scheme["flows"] = map[string]any{"clientCredentials": map[string]any{"tokenUrl": c.TokenURL, "scopes": map[string]any{}}}
				}
				saveDoc(t, file, doc)
				file = filepath.Join(repo, manifestFile)
				doc = jsonDoc(t, file)
				objectAt(doc, "/operations/jira.issue.get/authentication")["exchange"] = mode
				saveDoc(t, file, doc)
			})
			expectCall(t, f.session, jiraEnvelope, 200, issueProjection)
			expectCall(t, f.session, jiraEnvelope, 200, issueProjection)
			if exchanges.Load() != 1 || business.Load() != 2 {
				t.Fatal("token was not scoped and reused")
			}
			for mode := int32(1); mode <= 4; mode++ {
				reflectValue.Store(mode)
				expectCall(t, f.session, jiraEnvelope, 502, `{"code":"upstream_failed","status":502}`)
			}
			if err := ConfigureConnection(f.Store, f.g.Connection, nil); err != nil {
				t.Fatal(err)
			}
			expectCall(t, f.session, jiraEnvelope, 403, "")
			f.save(t, f.g.Connection, f.c)
			expire.Store(true)
			expectCall(t, f.session, jiraEnvelope, 502, "")
			expire.Store(false)
			revoke.Store(true)
			expectCall(t, f.session, jiraEnvelope, 403, "")
			if exchanges.Load() != 3 || business.Load() != 6 {
				t.Fatal("expired or revoked token reached service")
			}
			if containsSecret(f.logs.String(), []string{f.c.User, issued.Load().(string), witnessSecret}) {
				t.Fatal("secret in audit")
			}
		})
	}
}

func TestTokenCacheBindingAndExpiry(t *testing.T) {
	var issues atomic.Int32
	issuer := func() *httptest.Server {
		server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprintf(w, `"issued-%d"`, issues.Add(1))
		}))
		t.Cleanup(server.Close)
		return server
	}
	first, second := issuer(), issuer()
	s := &Session{client: first.Client(), tokens: map[string]token{}}
	try := func(name string, rev uint64, server *httptest.Server, want string) {
		t.Helper()
		c := Connection{Mode: "xray", BaseURL: server.URL, TokenURL: server.URL + "/api/v2/authenticate", TokenLifetimeSeconds: 60}
		req, _ := http.NewRequest("GET", server.URL+"/api/v2/issues", nil)
		now := time.Now()
		auth, err := s.authorize(t.Context(), req, name, c, rev, func() bool { return true })
		if err != nil || req.Header.Get("Authorization") != "Bearer "+want ||
			auth.expires.Before(now) || auth.expires.After(time.Now().Add(time.Minute)) {
			t.Fatal("wrong token binding or expiry")
		}
	}
	try("first", 1, first, "issued-1")
	try("first", 1, first, "issued-1")
	try("another", 1, first, "issued-2")
	try("first", 1, second, "issued-3")
	try("first", 2, second, "issued-4")
	expired := s.tokens["first"]
	expired.expires = time.Now().Add(-time.Second)
	s.tokens["first"] = expired
	try("first", 2, second, "issued-5")
	if _, err := xrayExpiry("opaque", time.Now(), 0); err == nil {
		t.Fatal("missing opaque token lifetime")
	}
}

func TestBoundedPagesAndRowProjection(t *testing.T) {
	var scenario string
	var f *trial
	f = newTrial(t, "jira", func(w http.ResponseWriter, r *http.Request) {
		project := "ABC-1"
		name := "first"
		second := r.URL.Query().Get("cursor") != ""
		if second {
			name = "second"
			if scenario == "other row" {
				project = "ABC-9"
			}
		}
		data := map[string]any{"key": "ABC-1", "rows": []any{map[string]any{"project": project, "name": name, "private": witnessSecret}}}
		link := *r.URL
		link.Scheme = "https"
		link.Host = r.Host
		query := link.Query()
		query.Set("cursor", "next")
		if scenario == "different filter" {
			query.Set("fields", "private")
		}
		link.RawQuery = query.Encode()
		if scenario == "different origin" {
			link.Host = "unadmitted.invalid"
		}
		if scenario == "different path" {
			link.Path = "/other"
		}
		if !second || scenario == "excess pages" {
			data["next"] = link.String()
		}
		if scenario == "revoked after first" && !second {
			if err := ConfigureConnection(f.Store, f.g.Connection, nil); err != nil {
				t.Error(err)
			}
		}
		json.NewEncoder(w).Encode(data)
	}, func(repo string, c *Connection) {
		file := filepath.Join(repo, "openapi.json")
		doc := jsonDoc(t, file)
		op := objectAt(doc, "/paths/~1rest~1api~13~1issue~1{issueKey}/get")
		op["parameters"] = append(op["parameters"].([]any), map[string]any{"name": "cursor", "in": "query", "schema": map[string]any{"type": "string", "maxLength": 20}})
		stringType := map[string]any{"type": "string"}
		providerRow := map[string]any{"type": "object", "properties": map[string]any{"name": stringType, "project": stringType}, "required": []string{"name", "project"}}
		publicRow := map[string]any{"type": "object", "additionalProperties": false, "properties": map[string]any{"name": stringType}, "required": []string{"name"}}
		schemas := objectAt(doc, "/components/schemas")
		schemas["ProviderIssue"] = map[string]any{"type": "object", "properties": map[string]any{"key": stringType, "rows": map[string]any{"type": "array", "items": providerRow}, "next": stringType}, "required": []string{"key", "rows"}}
		schemas["PublicIssue"] = map[string]any{"type": "object", "additionalProperties": false, "properties": map[string]any{"rows": map[string]any{"type": "array", "items": publicRow, "maxItems": 2}}, "required": []string{"rows"}}
		saveDoc(t, file, doc)
		file = filepath.Join(repo, manifestFile)
		doc = jsonDoc(t, file)
		policy := objectAt(doc, "/operations/jira.issue.get")
		policy["pagination"] = map[string]any{"next": "/next", "query": "cursor", "items": "rows", "maxPages": 2}
		proj := objectAt(doc, "/operations/jira.issue.get/response/200")
		proj["select"] = map[string]any{"rows": "/rows"}
		proj["requireEachEqual"] = []any{map[string]any{"items": "/rows", "field": "/project", "resource": "/key"}}
		saveDoc(t, file, doc)
	})
	for _, tc := range []struct {
		name   string
		status int
		calls  int32
		body   string
	}{
		{"two pages", 200, 2, `{"rows":[{"name":"first"},{"name":"second"}]}`},
		{"different origin", 502, 1, ""}, {"different path", 502, 1, ""}, {"different filter", 502, 1, ""},
		{"excess pages", 502, 2, ""}, {"other row", 502, 2, ""}, {"revoked after first", 403, 1, ""},
	} {
		scenario = tc.name
		before := f.calls.Load()
		expectCall(t, f.session, jiraEnvelope, tc.status, tc.body)
		if diff := f.calls.Load() - before; diff != tc.calls {
			t.Errorf("%s: %d provider requests, expected %d", tc.name, diff, tc.calls)
		}
	}
}

func TestContractOriginAndDispatchBudget(t *testing.T) {
	f := newTrial(t, "jira", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, issueResponse) }, nil)
	f.session.dispatches = maxDispatches - 1
	expectCall(t, f.session, jiraEnvelope, 200, issueProjection)
	expectCall(t, f.session, jiraEnvelope, 429, "")
	if f.calls.Load() != 1 {
		t.Fatal("continued beyond dispatch budget")
	}
	repo, _ := fixture(t, "jira")
	file := filepath.Join(repo, "openapi.json")
	doc := jsonDoc(t, file)
	doc["servers"] = []any{map[string]any{"url": "https://unadmitted.invalid"}}
	saveDoc(t, file, doc)
	rec, err := f.Registry.Import(repo, commitFiles(t, repo))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = f.Registry.Approve(rec.Revision); err != nil {
		t.Fatal(err)
	}
	g := f.g
	g.Approval = rec.Revision
	if _, err = f.Open([]Grant{g}, f.active.Load); err == nil {
		t.Fatal("admitted contract for a different origin")
	}
	bad := f.c
	bad.BaseURL = "http://127.0.0.1"
	b, _ := json.Marshal(bad)
	if ConfigureConnection(f.Store, "cleartext", bytes.NewReader(b)) == nil {
		t.Fatal("admitted cleartext connection")
	}
}

func TestRedirectDispatchBudget(t *testing.T) {
	f := newTrial(t, "jira", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/download", http.StatusFound)
	}, func(repo string, _ *Connection) {
		file := filepath.Join(repo, "openapi.json")
		doc := jsonDoc(t, file)
		responses := objectAt(doc, "/paths/~1rest~1api~13~1issue~1{issueKey}/get/responses")
		responses["302"] = map[string]any{"description": "Temporary file", "headers": map[string]any{
			"Location": map[string]any{"schema": map[string]any{"type": "string"}},
		}}
		saveDoc(t, file, doc)
		file = filepath.Join(repo, manifestFile)
		doc = jsonDoc(t, file)
		objectAt(doc, "/operations/jira.issue.get")["maxRedirects"] = 1
		saveDoc(t, file, doc)
	})
	f.g.RedirectTargets = []RedirectTarget{{URL: f.c.BaseURL + "/download"}}
	f.open(t)
	f.session.dispatches = maxDispatches - 1
	expectCall(t, f.session, jiraEnvelope, 429, `{"code":"limit_exceeded","status":429}`)
	if f.calls.Load() != 1 {
		t.Fatal("redirect exceeded the execution dispatch budget")
	}
}
