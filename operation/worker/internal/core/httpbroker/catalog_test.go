package httpbroker

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"kiao/credentialstore"
	"kiao/worker/internal/core/credentials"
)

func projectedSkills(t *testing.T) map[string][]byte {
	files := map[string][]byte{}
	for _, name := range []string{"managed-jira", "managed-asana"} {
		for _, file := range []string{manifestFile, "openapi.json", "schemas/task.json"} {
			if name == "managed-jira" && file == "schemas/task.json" {
				continue
			}
			for _, projection := range []string{".agents", ".claude"} {
				files["deployment/"+projection+"/skills/"+name+"/"+file] = read(t, filepath.Join("testdata", name, file))
			}
		}
	}
	return files
}

func TestManagedCredentialStore(t *testing.T) {
	specs, err := Discover(projectedSkills(t))
	if err != nil || len(specs) != 2 {
		t.Fatalf("projected contracts: %v, %v", specs, err)
	}
	store, err := credentials.Open(t.TempDir(), filepath.Join(t.TempDir(), "account"), "")
	if err != nil {
		t.Fatal(err)
	}
	manager := &Connections{Store: store, Discover: func(context.Context) ([]ConnectionSpec, error) {
		var published []ConnectionSpec
		for _, spec := range specs {
			published = append(published, spec.ForAgent("b", "Writer"), spec.ForAgent("a", "Editor"))
		}
		return published, nil
	}}
	catalog := &credentials.Catalog{Store: store, Connections: manager}
	mux := http.NewServeMux()
	for _, route := range catalog.Routes() {
		mux.HandleFunc(route.Pattern, route.Handler)
	}
	request := func(method, suffix, body string, status int) string {
		t.Helper()
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(method, "/credentials"+suffix, strings.NewReader(body)))
		if w.Code != status || w.Header().Get("Cache-Control") != "no-store" || strings.Contains(w.Body.String(), witnessSecret) {
			t.Fatalf("%s %s: HTTP %d, want %d, private response required", method, suffix, w.Code, status)
		}
		return w.Body.String()
	}
	list := func() map[string]credentials.Entry {
		t.Helper()
		var result struct{ Entries, Templates []credentials.Entry }
		if err := json.Unmarshal([]byte(request("GET", "", "", 200)), &result); err != nil {
			t.Fatal(err)
		}
		if len(result.Entries) != 2 {
			t.Fatalf("got %d entries, want two", len(result.Entries))
		}
		entries := map[string]credentials.Entry{}
		for _, e := range result.Entries {
			if e.Connection == nil || e.AllowSystemScripts != nil || e.Test != "" || e.Acquire != "" {
				t.Fatal("unexpected credential capabilities")
			}
			entries[e.Connection.Type] = e
		}
		return entries
	}
	if body := request("GET", "?local=true", "", 200); strings.Contains(body, "HTTP_BROKER.") {
		t.Fatal("local read unexpectedly included discovered templates")
	}
	initial := list()
	jira, asana := initial["atlassian-jira"], initial["asana"]
	requesters := []credentials.Requester{
		{Kind: "agent", Name: "Editor", ID: "a", Integration: "Jira", Purpose: "Read issues."},
		{Kind: "agent", Name: "Writer", ID: "b", Integration: "Jira", Purpose: "Read issues."},
	}
	if !slices.Equal(jira.Requesters, requesters) {
		t.Fatalf("shared setup lost its publications: %+v", jira.Requesters)
	}
	if jira.HasSecret || jira.Connection.AuthScheme != "jiraBasic" || jira.Connection.Mode != "basic" ||
		asana.HasSecret || asana.Connection.Mode != "bearer" || len(asana.Fields) != 3 {
		t.Fatal("expected separate Basic and bearer setup before any secret")
	}
	upstream := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, token, ok := r.BasicAuth()
		if !ok || user != "owner" || token != witnessSecret || r.URL.Path != "/rest/api/3/issue/ABC-1" {
			t.Error("unexpected authenticated request")
		}
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, issueResponse)
	}))
	defer upstream.Close()
	reg, err := OpenRegistry(store.Location())
	if err != nil {
		t.Fatal(err)
	}
	repo, commit := fixture(t, "jira")
	receipt, err := reg.Import(repo, commit)
	if err != nil {
		t.Fatal(err)
	}
	create := "/" + jira.ID + "issues"
	body := fmt.Sprintf(`{"url":%q,"user":"reader","secret":%q}`, upstream.URL, witnessSecret)
	for _, bad := range []string{
		`{"url":"http://example.com","user":"a","secret":"token"}`,
		`{"url":"https://example.com","secret":"token"}`,
		`{"url":"https://example.com","user":"a","secret":"token","allowSystemScripts":true}`,
		`{"url":"https://example.com","user":"a","secret":"token","mode":"bearer"}`,
	} {
		request("PUT", create, bad, 400)
	}
	request("PUT", "/HTTP_BROKER.unknown:issues", body, 400)
	request("PUT", create, body, 200)
	request("PUT", create, body, 400)
	request("PUT", "/"+asana.ID+"tasks", body, 400)
	request("PUT", "/"+asana.ID+"tasks", fmt.Sprintf(`{"url":%q,"secret":%q}`, upstream.URL, witnessSecret), 200)
	entries := list()
	saved := entries["atlassian-jira"]
	if !slices.Equal(saved.Requesters, requesters) {
		t.Fatalf("named connection lost its publications: %+v", saved.Requesters)
	}
	if !saved.HasSecret || !entries["asana"].HasSecret || saved.URL != upstream.URL || saved.User != "reader" ||
		saved.ID != credentialstore.HTTPBrokerPrefix+"issues" || saved.Connection.Name != "issues" {
		t.Fatal("missing public connection metadata")
	}
	if _, err := store.ScriptSecrets().Resolve(saved.ID, "secret"); err == nil {
		t.Fatal("broker credentials available to scripts")
	}
	request("PUT", "/"+saved.ID, `{"url":"https://other.example.com"}`, 400)
	request("PUT", "/"+saved.ID, `{"user":"owner"}`, 200)
	broker := &Broker{Store: store, Registry: reg, Transport: upstream.Client().Transport}
	grants := []Grant{{Approval: receipt.Revision, OperationID: "jira.issue.get", Connection: "issues", Resource: map[string]any{"type": "issue", "key": "ABC-1"}}}
	allowed := func() bool { return true }
	if _, err := broker.Open(grants, allowed); err == nil {
		t.Fatal("configuration approved an imported contract")
	}
	if _, err := reg.Approve(receipt.Revision); err != nil {
		t.Fatal(err)
	}
	withoutGrant, err := broker.Open(nil, allowed)
	if err != nil {
		t.Fatal(err)
	}
	expectCall(t, withoutGrant, jiraEnvelope, 403, "")
	session, err := broker.Open(grants, allowed)
	if err != nil {
		t.Fatal(err)
	}
	expectCall(t, session, jiraEnvelope, 200, issueProjection)
	manager.Discover = func(context.Context) ([]ConnectionSpec, error) {
		var published []ConnectionSpec
		for _, spec := range specs {
			published = append(published, spec.ForAgent("b", "Writer"))
		}
		return published, fmt.Errorf("partial: %s", witnessSecret)
	}
	if partial := list()["atlassian-jira"]; partial.Demand != credentials.Declared ||
		!slices.Equal(partial.Requesters, requesters[1:]) || len(partial.UnavailableSources) == 0 {
		t.Fatal("expected only verified publications and an incomplete check")
	}
	manager.Discover = func(context.Context) ([]ConnectionSpec, error) { return nil, fmt.Errorf("offline: %s", witnessSecret) }
	if offline := list()["atlassian-jira"]; offline.Demand != credentials.Unknown ||
		len(offline.Requesters) != 0 || len(offline.UnavailableSources) == 0 {
		t.Fatal("offline listing must not present cached agents as current")
	}
	if !strings.Contains(request("GET", "", "", 200), "connectionError") || !list()["atlassian-jira"].HasSecret {
		t.Fatal("saved connection disappeared offline")
	}
	if body := request("GET", "?local=true", "", 200); strings.Contains(body, "connectionError") || !strings.Contains(body, saved.ID) {
		t.Fatal("local read should return saved connections independently of discovery")
	}
	request("DELETE", "/"+saved.ID, "", 200)
	expectCall(t, session, jiraEnvelope, 403, "")
	if list()["atlassian-jira"].HasSecret {
		t.Fatal("revoked credential still marked as configured")
	}
	request("PUT", "/"+saved.ID, `{"url":"https://other.example.com","secret":"replacement"}`, 400)
	request("PUT", "/"+saved.ID, fmt.Sprintf(`{"secret":%q}`, witnessSecret), 200)
	restored, err := broker.Open(grants, allowed)
	if err != nil {
		t.Fatal(err)
	}
	expectCall(t, restored, jiraEnvelope, 200, issueProjection)
	if err := ConfigureConnection(store, "issues", nil); err != nil || list()["atlassian-jira"].HasSecret {
		t.Fatal("CLI revocation did not reach Credential Store")
	}
}

func TestConnectionSetupBindsSiteAndTokenExchange(t *testing.T) {
	const root = "deployment/.agents/skills/service/"
	const site = "https://api.example.com/v1"
	for _, mode := range []string{"xray", "graph"} {
		t.Run(mode, func(t *testing.T) {
			manifest := jsonDoc(t, "testdata/managed-jira/"+manifestFile)
			manifest["integration"] = "service"
			objectAt(manifest, "/operations/jira.issue.get/authentication")["exchange"] = mode
			doc := jsonDoc(t, "testdata/managed-jira/openapi.json")
			doc["servers"] = []any{map[string]any{"url": site}}
			scheme := objectAt(doc, "/components/securitySchemes/jiraBasic")
			issuer := "https://api.example.com/api/v2/authenticate"
			if mode == "graph" {
				issuer = "https://login.example.com/tenant/oauth2/v2.0/token"
				delete(scheme, "scheme")
				scheme["type"] = "oauth2"
				scheme["flows"] = map[string]any{"clientCredentials": map[string]any{"tokenUrl": issuer, "scopes": map[string]any{}}}
			} else {
				scheme["scheme"] = "bearer"
			}
			manifestJSON, _ := json.Marshal(manifest)
			openAPI, _ := json.Marshal(doc)
			files := map[string][]byte{root + manifestFile: manifestJSON, root + "openapi.json": openAPI,
				root + "agents/openai.yaml": []byte("interface:\n  display_name: SeRvice · Managed access\n")}
			store, err := credentials.Open(t.TempDir(), filepath.Join(t.TempDir(), "account"), "")
			if err != nil {
				t.Fatal(err)
			}
			manager := &Connections{Store: store, Discover: func(context.Context) ([]ConnectionSpec, error) { return Discover(files) }}
			snapshot, err := store.Snapshot()
			if err != nil {
				t.Fatal(err)
			}
			entries, templates, err := manager.List(t.Context(), snapshot, true)
			if err != nil || len(entries) != 1 || len(templates) != 1 {
				t.Fatalf("setup: %v, %v", entries, err)
			}
			entry := entries[0]
			if entry.Name != "SeRvice · Managed access" || entry.URL != site || !entry.Fields[1].ReadOnly ||
				entry.Fields[2].Label != "Client ID" || entry.Fields[3].Label != "Client secret" || entry.HasSecret {
				t.Fatal("expected client credentials with the fixed service site")
			}
			id := templates[0].ID + "reader"
			patch := credentials.Patch{URL: new("https://other.example.com"), User: new("client"), Secret: new(witnessSecret)}
			if _, err := manager.Change(t.Context(), id, &patch); err == nil {
				t.Fatal("accepted an undeclared site")
			}
			patch.URL = new(site)
			saved, err := manager.Change(t.Context(), id, &patch)
			if err != nil || !saved.HasSecret || saved.Connection.Mode != mode || saved.Connection.TokenURL != issuer {
				t.Fatalf("expected %s exchange at the declared issuer, got %v", mode, err)
			}
			snapshot, err = store.Snapshot()
			if err != nil {
				t.Fatal(err)
			}
			entries, _, err = manager.List(t.Context(), snapshot, true)
			if err != nil || len(entries) != 1 || entries[0].ID != saved.ID || entries[0].Connection.TokenURL != issuer {
				t.Fatal("saved exchange did not match its setup entry on reload")
			}
		})
	}
}

func TestDiscoveryIgnoresAnonymousAndIsolatesBrokenSkills(t *testing.T) {
	files := projectedSkills(t)
	for file, raw := range files {
		text := strings.ReplaceAll(string(raw), `"jiraBasic": []`, "")
		text = strings.ReplaceAll(text, `"scheme": "jiraBasic",`, "")
		files[file] = []byte(text)
	}
	specs, err := Discover(files)
	if err != nil || len(specs) != 1 || specs[0].Type != "asana" {
		t.Fatalf("expected only the authenticated service: %v, %v", specs, err)
	}
	files["deployment/.agents/skills/broken/kiao-broker.json"] = []byte("{")
	specs, err = Discover(files)
	if err == nil || len(specs) != 1 || specs[0].Type != "asana" {
		t.Fatalf("discovered %v, %v", specs, err)
	}
}

func TestConnectionChoicesGroupOperationsButDistinguishBindings(t *testing.T) {
	first := ConnectionSpec{Integration: "example", Type: "api", Scheme: "bearer", Mode: "bearer", Servers: []string{"https://b.example.com"}}
	second, gateway := first, first
	second.Servers = []string{"https://a.example.com"}
	gateway.Type = "gateway"
	manager := &Connections{Discover: func(context.Context) ([]ConnectionSpec, error) {
		return []ConnectionSpec{first, second, gateway, first}, nil
	}}
	specs, err := manager.specs(t.Context())
	if err != nil || len(specs) != 2 || specs[0].title() == specs[1].title() {
		t.Fatalf("expected two distinct choices: %v, %v", specs, err)
	}
	for _, spec := range specs {
		if !strings.Contains(spec.title(), spec.Type) || !spec.accepts(first.Servers[0]) ||
			spec.accepts(second.Servers[0]) != (spec.Type == "api") || spec.accepts("https://example.com") {
			t.Fatalf("incorrect server options: %v", spec)
		}
	}
}

func TestRequesterMatchesItsOwnIntegrationAndSite(t *testing.T) {
	first := ConnectionSpec{Integration: "first", Type: "shared", Scheme: "bearer", Mode: "bearer", Servers: []string{"https://a.example.com"}}
	second := first
	second.Integration, second.Servers = "second", []string{"https://b.example.com"}
	a := first.ForAgent("a", "Reader")
	b := second.ForAgent("b", "Reader")
	merged := mergeSpecs([]ConnectionSpec{b, a, b})
	if len(merged) != 1 {
		t.Fatal("identical bindings generated multiple choices")
	}
	want := []credentials.Requester{
		{Kind: "agent", Name: "Reader", ID: "a", Integration: "First"},
		{Kind: "agent", Name: "Reader", ID: "b", Integration: "Second"},
	}
	if !slices.Equal(merged[0].requesters(""), want) ||
		!slices.Equal(merged[0].requesters(first.Servers[0]), want[:1]) ||
		!slices.Equal(merged[0].requesters(second.Servers[0]), want[1:]) ||
		!slices.Equal(b.requesters(""), want[1:]) {
		t.Fatal("merged discovery lost an integration, crossed sites or mutated a cached descriptor")
	}
	saved := merged[0].entry("reports", savedConnection{Connection: Connection{BaseURL: second.Servers[0]}}, "")
	if saved.Name != "Second · Managed access · reports" || !slices.Equal(saved.Requesters, want[1:]) {
		t.Fatal("the saved connection should identify the integration for its site")
	}
	if operationExample("first", "jira.issue.get") != "" || operationExample("first", "first.unknown") != "" {
		t.Fatal("unexpected purpose for an unknown integration")
	}
}
