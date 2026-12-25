package runnerhttp

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	coreconfig "kiao/worker/internal/core/config"
	"kiao/worker/internal/core/credentials"
	httpkit "kiao/worker/internal/core/http"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
)

func TestDashboardProxiesPreserveTrailers(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Trailer", "X-Revision")
		io.WriteString(w, r.URL.Path)
		w.Header().Add("X-Revision", "one")
		w.Header().Add("X-Revision", "two")
	}))
	defer upstream.Close()
	api := &Service{cfg: &runnerconfig.Config{HybridflowURL: upstream.URL, AgenticURL: upstream.URL}}
	for prefix, handle := range map[string]http.HandlerFunc{
		"/hybridflow-store-api":  api.HandleHybridflowStore,
		"/agentic-resources-api": api.HandleResourceManager,
	} {
		t.Run(prefix, func(t *testing.T) {
			w := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, prefix+"/agents", nil)
			httpkit.TraceMiddleware(nil, handle).ServeHTTP(w, req)
			res := w.Result()
			defer res.Body.Close()
			if !w.Flushed || w.Code != http.StatusOK || w.Body.String() != "/agents" ||
				res.Header.Get("X-Revision") != "" || !slices.Equal(res.Trailer.Values("X-Revision"), []string{"one", "two"}) {
				t.Fatalf("flushed=%v, response: %d %q %v", w.Flushed, w.Code, w.Body, res.Trailer)
			}
		})
	}
}

func TestDashboardProxiesFollowCurrentServiceCredentials(t *testing.T) {
	s, err := credentials.Open(t.TempDir(), filepath.Join(t.TempDir(), "vault"), "")
	if err != nil {
		t.Fatal(err)
	}
	api := &Service{cfg: &runnerconfig.Config{Config: &coreconfig.Config{AuthMode: "debug"}, Credentials: s}}
	t.Setenv("KIAO_HYBRIDFLOW_ACTOR", "owner")
	for _, tc := range []struct {
		id, prefix string
		handle     http.HandlerFunc
	}{
		{credentials.Hybridflow, "/hybridflow-store-api", api.HandleHybridflowStore},
		{credentials.ResourceManager, "/agentic-resources-api", api.HandleResourceManager},
	} {
		t.Run(tc.id, func(t *testing.T) {
			request := func() *httptest.ResponseRecorder {
				r := httptest.NewRequest("POST", tc.prefix+"/things/a%2Fb?after=1&access_token=browser-query", strings.NewReader("fixture"))
				r.Header.Set("Cookie", "fixture=browser-cookie")
				r.Header.Set("X-Kiao-Actor", "forged")
				w := httptest.NewRecorder()
				tc.handle(w, r)
				return w
			}
			if w := request(); w.Code != http.StatusServiceUnavailable {
				t.Fatalf("unset: HTTP %d", w.Code)
			}
			for _, token := range []string{"first", "second"} {
				up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					body, _ := io.ReadAll(r.Body)
					if r.Method != "POST" || r.URL.EscapedPath() != "/prefix/things/a%2Fb" || r.URL.RawQuery != "after=1" || string(body) != "fixture" {
						t.Errorf("upstream request changed: %s %s", r.Method, r.URL)
					}
					if r.Header.Get("Authorization") != "Bearer "+token || r.Header.Get("Cookie") != "" || r.Header.Get("X-Kiao-Actor") == "forged" {
						t.Error("untrusted or stale upstream headers")
					}
					fmt.Fprint(w, token)
				}))
				if err := s.Put(tc.id, credentials.Values{URL: up.URL + "/prefix", Secret: token}); err != nil {
					t.Fatal(err)
				}
				w := request()
				up.Close()
				if w.Code != 200 || w.Body.String() != token {
					t.Fatalf("replacement was not applied: HTTP %d", w.Code)
				}
			}
			if err := s.Put(tc.id, credentials.Values{}); err != nil {
				t.Fatal(err)
			}
			if w := request(); w.Code != 503 {
				t.Fatal("clear didn't stop the proxy", w.Code)
			}
		})
	}
}

func TestProbeRequiresTheExpectedAuthenticatedResponse(t *testing.T) {
	for _, tc := range []struct {
		body, field string
		pass        bool
	}{
		{`{"boards":[]}`, "boards", true}, {`{"agents":[]}`, "boards", false}, {`{"boards":"signed out"}`, "boards", false},
		{`{"type":"anonymous"}`, "accountId", false}, {`{"accountId":"test-owner"}`, "accountId", true},
	} {
		up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, tc.body) }))
		err := probe(t.Context(), credentials.Values{}, up.URL, tc.field)
		up.Close()
		if (err == nil) != tc.pass {
			t.Errorf("field %s in %s: %v", tc.field, tc.body, err)
		}
	}
}
