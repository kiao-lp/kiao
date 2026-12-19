package bitbucket

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/credentials"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func delegatedFixture(t *testing.T) (DelegatedStatus, containerexec.Grant) {
	t.Helper()
	store, err := credentials.Open(t.TempDir(), filepath.Join(t.TempDir(), "vault"), "")
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Put(credentials.Bitbucket, credentials.Values{Secret: "fixture-token"}); err != nil {
		t.Fatal(err)
	}
	return DelegatedStatus{Store: store}, containerexec.Grant{
		Operation: containerexec.Operation{Transport: StatusTransport, Destination: apiOrigin,
			Resource: repositoriesPath + "team/repo/pullrequests/42", Method: http.MethodGet},
		Credential: credentials.Bitbucket,
	}
}

func TestDelegatedStatusChecksGrantAndCurrentCredential(t *testing.T) {
	transport, grant := delegatedFixture(t)
	transport.HTTP = roundTripFunc(func(*http.Request) (*http.Response, error) {
		t.Fatal("a request left the worker for a refused grant")
		return nil, nil
	})
	refused := func(g containerexec.Grant) {
		t.Helper()
		if transport.Check(g) == nil || transport.Execute(t.Context(), g, nil, io.Discard) == nil {
			t.Fatal("accepted an invalid grant")
		}
	}
	for _, change := range []func(*containerexec.Grant){
		func(g *containerexec.Grant) { g.Transport = "http-status" },
		func(g *containerexec.Grant) { g.Destination = "https://example.com" },
		func(g *containerexec.Grant) { g.Destination = "http://" + apiHost },
		func(g *containerexec.Grant) { g.Method = http.MethodPost },
		func(g *containerexec.Grant) { g.Credential = credentials.Hybridflow },
	} {
		g := grant
		change(&g)
		refused(g)
	}
	for _, path := range []string{"", "/2.0/user", "team/repo/pullrequests/42",
		repositoriesPath + "team/../pullrequests/42", repositoriesPath + "team/re%2Fpo/pullrequests/42",
		grant.Resource + "/comments", repositoriesPath + "team/repo/pullrequests/0", grant.Resource + "?fields=author",
		repositoriesPath + "team/repo/commit/main/statuses", repositoriesPath + "team/repo/commit/abcdef1/statuses/build"} {
		g := grant
		g.Resource = path
		refused(g)
	}
	if err := transport.Check(grant); err != nil {
		t.Fatal(err)
	}
	v := credentials.Values{User: "test@example.com", Secret: "replacement-token"}
	if err := transport.Store.Put(credentials.Bitbucket, v); err != nil {
		t.Fatal(err)
	}
	transport.HTTP = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		user, token, ok := r.BasicAuth()
		if !ok || user != v.User || token != v.Secret || r.URL.String() != apiOrigin+grant.Resource+"?fields=state" {
			t.Error("did not use the current account and exact PR")
		}
		w := httptest.NewRecorder()
		w.Header().Set("X-Reflected", r.Header.Get("Authorization"))
		_ = json.NewEncoder(w).Encode(map[string]string{"state": "OPEN", "diagnostic": v.Secret})
		return w.Result(), nil
	})
	var result bytes.Buffer
	if err := transport.Execute(t.Context(), grant, nil, &result); err != nil || result.String() != "{\"state\":\"OPEN\"}\n" {
		t.Fatal("expected only the public pull request state")
	}
	if err := transport.Store.Put(credentials.Bitbucket, credentials.Values{}); err != nil {
		t.Fatal(err)
	}
	refused(grant)
}

func TestDelegatedCommitStatusChecksEveryPage(t *testing.T) {
	transport, grant := delegatedFixture(t)
	grant.Resource = repositoriesPath + "team/repo/commit/abcdef1/statuses"
	base := apiOrigin + grant.Resource
	for _, tc := range []struct {
		name, next string
		allowed    bool
	}{
		{"same collection", base + "?page=opaque&pagelen=10", true},
		{"selected fields", base + "?fields=next%2Cvalues.state&page=2", true},
		{"foreign origin", "https://example.com" + grant.Resource + "?page=2", false},
		{"other repository", strings.Replace(base, "/repo/", "/other/", 1) + "?page=2", false},
		{"other commit", strings.Replace(base, "abcdef1", "abcdef2", 1) + "?page=2", false},
		{"encoded path", strings.Replace(base, "/team/", "/%74eam/", 1) + "?page=2", false},
		{"other fields", base + "?page=2&fields=values.name", false},
		{"filter", base + "?page=2&q=state", false},
		{"duplicate parameter", base + "?page=2&page=3", false},
		{"fragment", base + "?page=2#part", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			transport.HTTP = roundTripFunc(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.URL.EscapedPath() != grant.Resource || r.URL.Query().Get("fields") != "next,values.state" ||
					r.Header.Get("Authorization") != "Bearer fixture-token" {
					t.Error("unexpected authenticated request")
				}
				w := httptest.NewRecorder()
				if calls == 1 {
					_ = json.NewEncoder(w).Encode(map[string]any{"next": tc.next, "values": []map[string]string{{"state": "SUCCESSFUL"}}})
				} else {
					io.WriteString(w, `{"values":[{"state":"FAILED"}]}`)
				}
				return w.Result(), nil
			})
			var result bytes.Buffer
			err := transport.Execute(t.Context(), grant, nil, &result)
			if tc.allowed {
				if calls != 2 || err != nil || strings.TrimSpace(result.String()) != `{"state":"FAILED"}` {
					t.Fatal("second page did not determine the build status")
				}
			} else if calls != 1 || err == nil || result.Len() != 0 {
				t.Fatal("unapproved continuation reached the provider or returned a state")
			}
		})
	}
}

func TestDelegatedStatusKeepsProviderDiagnosticsPrivate(t *testing.T) {
	transport, grant := delegatedFixture(t)
	for _, status := range []int{http.StatusOK, http.StatusTemporaryRedirect, http.StatusUnauthorized} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			calls := 0
			transport.HTTP = roundTripFunc(func(r *http.Request) (*http.Response, error) {
				calls++
				w := httptest.NewRecorder()
				w.Header().Set("X-Echo", r.Header.Get("Authorization"))
				w.Header().Set("Location", r.URL.String())
				w.WriteHeader(status)
				_ = json.NewEncoder(w).Encode(map[string]string{"state": r.Header.Get("Authorization")})
				return w.Result(), nil
			})
			var result bytes.Buffer
			err := transport.Execute(t.Context(), grant, nil, &result)
			if err == nil || strings.Contains(err.Error(), "fixture-token") || calls != 1 || result.Len() != 0 {
				t.Fatal("a provider diagnostic or redirect escaped the status check")
			}
		})
	}
}

func TestDelegatedStatusCancelsAnActiveRequest(t *testing.T) {
	transport, grant := delegatedFixture(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	started := make(chan struct{})
	transport.HTTP = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		close(started)
		<-r.Context().Done()
		return nil, r.Context().Err()
	})
	done := make(chan error, 1)
	go func() { done <- transport.Execute(ctx, grant, nil, io.Discard) }()
	select {
	case <-started:
	case <-done:
		t.Fatal("the check ended before starting the request")
	case <-time.After(2 * time.Second):
		t.Fatal("the request did not start")
	}
	cancel()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("the cancelled status check returned success")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the active request survived cancellation")
	}
}
