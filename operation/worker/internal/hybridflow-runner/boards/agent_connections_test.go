package boards

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/core/httpbroker"
)

func TestPublishedConnectionsTrackLatestVerifiedPublications(t *testing.T) {
	lock := []byte("published dependency lock")
	type listedPublication struct {
		ManagedAgentVersion
		HasBrokerManifest *bool `json:"hasBrokerManifest,omitempty"`
	}
	type listedAgent struct {
		Archived  bool               `json:"archived"`
		Published *listedPublication `json:"published"`
	}
	version := ManagedAgentVersion{AgentID: "equipped", Commit: strings.Repeat("a", 40), LockDigest: fmt.Sprintf("%x", sha256.Sum256(lock))}
	files := map[string][]byte{"deployment/apm.lock.yaml": lock}
	for _, name := range []string{"openapi.json", "kiao-broker.json"} {
		data, err := os.ReadFile(filepath.Join("../../core/httpbroker/testdata/managed-jira", name))
		if err != nil {
			t.Fatal(err)
		}
		files["deployment/.claude/skills/managed-jira/"+name] = data
	}
	var reads, phase atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.Header.Get("Authorization") != "Bearer manager-token" {
			t.Error("expected a manager read")
		}
		switch r.URL.Path {
		case "/agents":
			v := listedPublication{ManagedAgentVersion: version, HasBrokerManifest: new(true)}
			skipped := listedPublication{HasBrokerManifest: new(false)}
			agents := []listedAgent{{}, {Archived: true, Published: &v}, {Published: &skipped}}
			switch phase.Load() {
			case 1:
				v.LockDigest = strings.Repeat("b", 64)
			case 2:
				v.Commit = strings.Repeat("c", 40)
			case 3:
				v.AgentID = "../other"
			case 4:
				http.Error(w, "offline", http.StatusServiceUnavailable)
				return
			case 7:
				v.Name = "Published reader"
				v.HasBrokerManifest = nil
				v.Instructions = "private-agent-instructions"
			case 6:
				fmt.Fprint(w, "{}")
				return
			}
			if phase.Load() != 5 {
				agents = append(agents, listedAgent{Published: &v})
			}
			json.NewEncoder(w).Encode(map[string]any{"agents": agents})
		case "/agents/equipped/packages/" + version.Commit, "/agents/equipped/packages/" + strings.Repeat("c", 40):
			reads.Add(1)
			bundle := maps.Clone(files)
			if phase.Load() == 7 {
				bundle["deployment/.claude/skills/broken/kiao-broker.json"] = []byte("{")
			}
			json.NewEncoder(w).Encode(AgentPackage{Format: agentPackageFormat, Project: "deployment", Commit: version.Commit, Files: bundle})
		default:
			t.Errorf("unexpected request: %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	client := NewHybridflowStore("http://127.0.0.1:1", "")
	client.ResourceURL, client.ResourceToken = server.URL, "manager-token"
	discover := client.PublishedConnections()
	for _, scenario := range []struct {
		phase, count, reads int32
		failed              bool
	}{
		{0, 1, 1, false}, {0, 1, 1, false}, // no second download
		{1, 0, 2, true}, {2, 0, 3, true}, // wrong lock or commit
		{3, 0, 3, true}, {4, 0, 3, true}, // invalid reference or offline
		{0, 1, 4, false}, {5, 0, 4, false}, {0, 1, 5, false}, // remove and reinstall
		{6, 0, 5, true}, // malformed listing
	} {
		phase.Store(scenario.phase)
		specs, err := discover(t.Context())
		if (err != nil) != scenario.failed || len(specs) != int(scenario.count) || reads.Load() != scenario.reads {
			t.Fatalf("phase %d: %v, %v, %d downloads", scenario.phase, specs, err, reads.Load())
		}
	}

	// A valid integration in a partly unreadable publication still has a
	// requester. The next read retries that package instead of caching it.
	phase.Store(5)
	if _, err := discover(t.Context()); err != nil {
		t.Fatal(err)
	}
	phase.Store(7)
	store, err := credentials.Open(t.TempDir(), filepath.Join(t.TempDir(), "account"), "")
	if err != nil {
		t.Fatal(err)
	}
	snapshot, err := store.Snapshot()
	if err != nil {
		t.Fatal(err)
	}
	manager := httpbroker.Connections{Discover: discover}
	for range 2 {
		entries, _, err := manager.List(t.Context(), snapshot, true)
		if err == nil || len(entries) != 1 || entries[0].Demand != credentials.Declared ||
			len(entries[0].UnavailableSources) == 0 || len(entries[0].Requesters) != 1 {
			t.Fatal("expected a verified request and a partial publication warning")
		}
		r := entries[0].Requesters[0]
		if r.Name != "Published reader" || r.ID != version.AgentID || r.Integration != "Jira" || r.Purpose != "Read issues." {
			t.Fatalf("unexpected publication requester: %+v", r)
		}
		raw, err := json.Marshal(entries)
		if err != nil || strings.Contains(string(raw), "private-agent-instructions") {
			t.Fatal("private agent instructions escaped into the catalogue")
		}
	}
	if reads.Load() != 7 {
		t.Fatal("partial package was not retried")
	}
}
