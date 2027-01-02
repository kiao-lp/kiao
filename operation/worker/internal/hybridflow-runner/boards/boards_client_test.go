package boards

import (
	"encoding/json"
	"errors"
	"io"
	"kiao/worker/internal/core/http"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSchemaJSONResponses(t *testing.T) {
	const schema = `{"type":"integer","maximum":9007199254740993}`
	const node = `{"type":"value","valueType":"json-schema","value":` + schema
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/schema-values/invalid":
			_, _ = w.Write([]byte(node + `,"tags":[1,false]}`))
		case "/schema-values/refused":
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":"unknown schema"}`))
		case "/schema-values/broken":
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":false}`))
		case "/schema-values/valid":
			_, _ = w.Write([]byte(node + `}`))
		}
	}))
	defer server.Close()
	client := NewHybridflowStore(server.URL, "")
	var mismatch *json.UnmarshalTypeError
	if value, err := client.Schema("invalid"); value != nil || !errors.As(err, &mismatch) {
		t.Fatalf("invalid node returned %s, %v", value, err)
	}
	for id, want := range map[string]string{"refused": "unknown schema", "broken": "hybridflow-store returned 400 Bad Request"} {
		value, err := client.Schema(id)
		var refusal *httpkit.HTTPError
		if value != nil || !errors.As(err, &refusal) || refusal.Status != http.StatusBadRequest || refusal.Msg != want {
			t.Fatalf("%s returned %s, %v", id, value, err)
		}
	}
	if value, err := client.Schema("valid"); err != nil || string(value) != schema {
		t.Fatalf("valid schema returned %s, %v", value, err)
	}
}

func TestRecordExecutionExcludesCatalogueHints(t *testing.T) {
	for _, hint := range []string{"true", "false"} {
		t.Run(hint, func(t *testing.T) {
			var agent ManagedAgent
			if err := json.Unmarshal([]byte(`{"published":{"agentId":"coder","tag":"v1.2.3","hasBrokerManifest":`+hint+`}}`), &agent); err != nil {
				t.Fatal(err)
			}
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var record struct {
					Agent map[string]any `json:"agent"`
				}
				if err := json.NewDecoder(r.Body).Decode(&record); err != nil {
					t.Error(err)
				}
				if _, found := record.Agent["hasBrokerManifest"]; found || record.Agent["agentId"] != "coder" || record.Agent["version"] != "1.2.3" {
					t.Errorf("unexpected execution agent: %v", record.Agent)
				}
				w.WriteHeader(http.StatusNoContent)
			}))
			defer server.Close()
			client := NewHybridflowStore(server.URL, "")
			if err := client.RecordExecution("board", TaskExecution{FlowNodeID: "node", Agent: agent.Published}); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestKiaoReadyClaimUsesCurrentRunnerIdentity(t *testing.T) {
	for _, id := range []string{"lab", ""} {
		t.Run("runner="+id, func(t *testing.T) {
			cfg := &runnerconfig.Config{HybridflowURL: "http://store.test"}
			client := ConfiguredStore(cfg)
			cfg.AdoptRunnerID(id)
			client.Client.Transport = captureEndpoint(func(r *http.Request) (*http.Response, error) {
				if r.Method == http.MethodPost {
					var claim map[string]any
					if err := json.NewDecoder(r.Body).Decode(&claim); err != nil {
						t.Fatal(err)
					}
					if got, found := claim["runnerId"]; (id == "" && found) || (id != "" && got != id) {
						t.Errorf("runner %q sent claim %+v", id, claim)
					}
				}
				return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"flowNodes":[{"id":"boot","type":"kiao-ready","enabled":true}]}`))}, nil
			})
			if _, err := client.Start("work", "boot", "run"); err != nil {
				t.Fatal(err)
			}
		})
	}
}
