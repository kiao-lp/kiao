package runnerhttp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	legacy "kiao/worker/internal/hybridflow-runner/bitbucket"
	"kiao/worker/internal/hybridflow-runner/config"
)

type a2StatusTransport func(*http.Request) (*http.Response, error)

func (f a2StatusTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func TestLotA2HistoricalBitbucketStatus(t *testing.T) {
	dir := os.Getenv("KIAO_A_PACKAGE")
	var corpus struct{ Cases map[string]json.RawMessage }
	var cases []struct {
		Scenario string
		Resource struct{ Commit string }
		Expected struct{ State string }
		Legacy   []struct {
			Path     string
			Response struct {
				JSON map[string]any `json:"json"`
			}
		}
	}
	raw, err := os.ReadFile(filepath.Join(dir, "tests/r2.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &corpus); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(corpus.Cases["bitbucket.commit.build_state"], &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) == 0 {
		t.Fatal("aucun cas de statut historique")
	}
	settings := config.BitbucketConfig{AtlassianToken: config.AtlassianToken{Token: "historical-status-witness"}, Workspace: "team", Repository: "app"}
	for _, test := range cases {
		t.Run(test.Scenario, func(t *testing.T) {
			check, err := legacy.NewCommit(settings, test.Resource.Commit)
			if err != nil {
				t.Fatal(err)
			}
			var pages []map[string]any
			for _, step := range test.Legacy {
				pages = append(pages, step.Response.JSON)
			}
			a2HistoricalState(t, settings, check, test.Legacy[0].Path, pages, test.Expected.State, "next,values.state")
		})
	}
	t.Run("pull-request", func(t *testing.T) {
		check, err := legacy.NewPullRequest(settings, "21")
		if err != nil {
			t.Fatal(err)
		}
		a2HistoricalState(t, settings, check, "/2.0/repositories/team/app/pullrequests/21",
			[]map[string]any{{"state": "MERGED"}}, "MERGED", "state")
	})
}

func a2HistoricalState(t *testing.T, settings config.BitbucketConfig, check legacy.StatusCheck,
	path string, pages []map[string]any, expected, fields string) {
	t.Helper()
	var seen atomic.Int32
	target := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		i := int(seen.Add(1)) - 1
		if i >= len(pages) || r.Header.Get("Authorization") != "Bearer "+settings.Token || r.URL.Path != path {
			t.Error("requête du canal historique inattendue")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if i == 0 && r.URL.Query().Get("fields") != fields {
			t.Error("champs du canal historique inattendus")
		}
		result := make(map[string]any)
		for k, v := range pages[i] {
			result[k] = v
		}
		if next, ok := result["next"].(string); ok {
			result["next"] = "https://api.bitbucket.org" + next
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(result)
	}))
	defer target.Close()
	loopback, err := url.Parse(target.URL)
	if err != nil {
		t.Fatal(err)
	}
	client := legacy.NewClient()
	client.Transport = a2StatusTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.Host != "api.bitbucket.org" || req.URL.Scheme != "https" {
			t.Error("origine du canal historique inattendue")
			return nil, context.Canceled
		}
		copy := req.Clone(req.Context())
		copy.URL.Host = loopback.Host
		return target.Client().Transport.RoundTrip(copy)
	})
	result, err := check(context.Background(), client)
	if err != nil || result != expected || int(seen.Load()) != len(pages) {
		t.Fatalf("canal historique : état %q, pages %d, erreur %v", result, seen.Load(), err)
	}
}
