package httpbroker

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"kiao/worker/internal/core/credentials"
)

type asanaRoundTripFunc func(*http.Request) (*http.Response, error)

func (f asanaRoundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func TestAsanaManagedConnection(t *testing.T) {
	const pat = "1/fixture:asana-token"
	store, err := credentials.Open(t.TempDir(), filepath.Join(t.TempDir(), "account"), "")
	if err != nil {
		t.Fatal(err)
	}
	spec := ConnectionSpec{Integration: "asana", Type: "asana", Scheme: "asanaBearer", Mode: "bearer", Servers: []string{asanaSite}}
	accountStatus := http.StatusOK
	transport := asanaRoundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Scheme != "https" || r.URL.Host != "app.asana.com" || r.Method != http.MethodGet ||
			r.Header.Get("Authorization") != "Bearer "+pat {
			t.Error("unexpected Asana request")
		}
		w := httptest.NewRecorder()
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/1.0/users/me":
			if r.URL.RawQuery != "opt_fields=name" {
				t.Error("the test should request only the account name")
			}
			w.WriteHeader(accountStatus)
			fmt.Fprintf(w, `{"data":{"name":"Asana Tester","email":%q}}`, pat)
		case "/api/1.0/tasks/12001":
			io.WriteString(w, `{"data":{"gid":"12001","name":"Task","completed":false}}`)
		default:
			t.Error("unexpected Asana path")
			w.WriteHeader(http.StatusNotFound)
		}
		return w.Result(), nil
	})
	catalog := &credentials.Catalog{Store: store, Connections: &Connections{
		Store: store, Discover: func(context.Context) ([]ConnectionSpec, error) { return []ConnectionSpec{spec}, nil },
		transport: transport,
	}}
	mux := http.NewServeMux()
	for _, route := range catalog.Routes() {
		mux.HandleFunc(route.Pattern, route.Handler)
	}
	request := func(method, suffix, body string, status int) string {
		t.Helper()
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(method, "/credentials"+suffix, strings.NewReader(body)))
		if w.Code != status || strings.Contains(w.Body.String(), pat) {
			t.Fatalf("%s %s returned status %d, want %d with a private response", method, suffix, w.Code, status)
		}
		return w.Body.String()
	}
	entry := spec.entry("", savedConnection{}, "")
	field := entry.Fields[len(entry.Fields)-1]
	if entry.Test != asanaAccountTest || field.Label != "Personal access token" || !regexp.MustCompile(field.Pattern).MatchString(pat) {
		t.Fatal("the Asana form should accept a PAT and offer an account test")
	}
	create := "/" + spec.prefix() + "tasks"
	id := "/HTTP_BROKER.tasks"
	request(http.MethodPut, create, fmt.Sprintf(`{"url":%q,"secret":"fixture\r\nnewline"}`, asanaSite), http.StatusBadRequest)
	body := fmt.Sprintf(`{"url":%q,"secret":%q}`, asanaSite, pat)
	request(http.MethodPut, create, body, http.StatusOK)
	revision := store.Revision(id[1:])
	test := id + "/test"
	if result := request(http.MethodPost, test, "", http.StatusOK); !strings.Contains(result, `"verifiedAccount":"Asana Tester"`) ||
		!strings.Contains(result, `"tested":true`) || store.Revision(id[1:]) != revision {
		t.Fatal("the test should identify the account without changing the credential revision")
	}
	if result := request(http.MethodGet, "?local=true", "", http.StatusOK); !strings.Contains(result, `"verifiedAccount":"Asana Tester"`) {
		t.Fatal("the verified account should survive a catalogue refresh")
	}
	registry, err := OpenRegistry(store.Location())
	if err != nil {
		t.Fatal(err)
	}
	repo, commit := fixture(t, "asana")
	receipt, err := registry.Import(repo, commit)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := registry.Approve(receipt.Revision); err != nil {
		t.Fatal(err)
	}
	broker := &Broker{Registry: registry, Store: store, Transport: transport}
	session, err := broker.Open([]Grant{{Approval: receipt.Revision, OperationID: "asana.task.get",
		Connection: "tasks", Resource: map[string]any{"type": "task", "gid": "12001"}}}, func() bool { return true })
	if err != nil {
		t.Fatal(err)
	}
	expectCall(t, session, `{"integration":"asana","operation":"asana.task.get","resource":{"type":"task","gid":"12001"},"parameters":{}}`,
		http.StatusOK, `{"completed":false,"gid":"12001","name":"Task"}`)
	accountStatus = http.StatusUnauthorized
	request(http.MethodPost, test, "", http.StatusBadRequest)
	if strings.Contains(request(http.MethodGet, "", "", http.StatusOK), "Asana Tester") {
		t.Fatal("a failed test must clear the displayed account")
	}
	accountStatus = http.StatusOK
	request(http.MethodPost, test, "", http.StatusOK)
	if result := request(http.MethodPut, id, `{"secret":"1/fixture:replacement"}`, http.StatusOK); strings.Contains(result, "Asana Tester") {
		t.Fatal("a replacement token must start untested")
	}
	other := Connection{Type: "other", Mode: "bearer", AuthScheme: "bearer", BaseURL: asanaSite, Secret: pat}
	if other.valid() {
		t.Fatal("other bearer connections must retain their validation")
	}
}
