package agentclient

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"kiao/credentialstore"
)

func TestAgentProxyFlushesParameterizedEventStream(t *testing.T) {
	const media = `Text/Event-Stream; charset="utf-8"`
	const event = "data: agent prêt\n\n"
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", media)
		// With a known length, only the event-stream type triggers immediate flushing.
		w.Header().Set("Content-Length", strconv.Itoa(len(event)))
		fmt.Fprint(w, event)
	}))
	defer upstream.Close()
	client, err := New(upstream.URL, "", nil, true)
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	client.Proxy().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/agents", nil))
	if !rec.Flushed || rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != media || rec.Body.String() != event {
		t.Fatalf("flushed=%v, response: %d %v %q", rec.Flushed, rec.Code, rec.Header(), rec.Body)
	}
}

func TestAgentClientUsesCurrentWorkerCredential(t *testing.T) {
	dir := t.TempDir()
	location := credentialstore.Location{Directory: dir, Context: credentialstore.Context{RootID: "example"}}
	c, err := New("invalid bootstrap", "old", &location, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err = c.connection(); err == nil {
		t.Fatal("expected a recoverable unconfigured service")
	}
	for _, token := range []string{"fixture-one", "fixture-two"} {
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/base/agents/test" || r.Header.Get("Authorization") != "Bearer "+token {
				t.Error("wrong destination or outdated bearer")
			}
			fmt.Fprint(w, `{"id":"test","name":"Test"}`)
		}))
		vault, err := credentialstore.Load(filepath.Join(dir, credentialstore.Filename))
		if err != nil {
			t.Fatal(err)
		}
		vault.Put(location.Context.InstanceScope(), credentialstore.ResourceManager, credentialstore.Record{Values: credentialstore.Values{URL: upstream.URL + "/base", Secret: token}, Seed: true})
		data, err := vault.Encode()
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, credentialstore.Filename), data, 0600); err != nil {
			t.Fatal(err)
		}
		agent, err := c.FindAgent(t.Context(), "test")
		upstream.Close()
		if err != nil || agent.ID != "test" {
			t.Fatal("failed to resolve agent", err)
		}
	}
	const launchURL = "http://127.0.0.1:31002"
	local, err := New(launchURL, "launch-fixture", &location, true)
	if err != nil {
		t.Fatal(err)
	}
	base, token, err := local.connection()
	if err != nil || base.String() != launchURL || token != "launch-fixture" {
		t.Fatal("the co-located store did not use this launch's connection", err)
	}
}
