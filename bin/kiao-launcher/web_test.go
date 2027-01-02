package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// A stand-in for the installed layout: an install directory with a web/ in it, holding an
// index.html and one hashed chunk.
func serverOnBundle(t *testing.T) http.Handler {
	t.Helper()
	installDir := t.TempDir()
	webDir := filepath.Join(installDir, "web")
	if err := os.MkdirAll(filepath.Join(webDir, "assets"), 0o755); err != nil {
		t.Fatal(err)
	}
	for name, body := range map[string]string{
		"index.html":                "<!DOCTYPE html><title>Dashboard</title>",
		"assets/flowDiagram-Bpc.js": "export const diagram = {};",
		"sw.js":                     "// a precaching worker from some earlier build",
	} {
		if err := os.WriteFile(filepath.Join(webDir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return newFrontServer(installDir, t.TempDir(), 48400, 48401, "", &plantUML{})
}

// emptyInstall is an install directory with nothing in it but the web/ the front server expects.
func emptyInstall(t *testing.T) string {
	t.Helper()
	installDir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(installDir, "web"), 0o755); err != nil {
		t.Fatal(err)
	}
	return installDir
}

func get(t *testing.T, h http.Handler, path string, headers map[string]string) *http.Response {
	t.Helper()
	r := httptest.NewRequest(http.MethodGet, path, nil)
	for k, v := range headers {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w.Result()
}

// The bug this exists to keep fixed: a lazily imported chunk that is not on disk — the state every
// reinstall leaves a browser holding the previous bundle in — must come back as a 404 and not as
// index.html, which the browser reports as "Failed to fetch dynamically imported module".
func TestAMissingChunkIs404NotIndexHTML(t *testing.T) {
	h := serverOnBundle(t)

	res := get(t, h, spaBase+"assets/flowDiagram-BU_.js", map[string]string{"Sec-Fetch-Dest": "script"})
	if res.StatusCode != http.StatusNotFound {
		t.Errorf("a chunk that is not there answered %d, want 404", res.StatusCode)
	}
	if ct := res.Header.Get("Content-Type"); strings.Contains(ct, "text/html") {
		t.Errorf("a missing chunk answered with %s — that is index.html where JavaScript was asked for", ct)
	}

	// The chunk that is there is still served, as JavaScript.
	res = get(t, h, spaBase+"assets/flowDiagram-Bpc.js", map[string]string{"Sec-Fetch-Dest": "script"})
	if res.StatusCode != http.StatusOK {
		t.Fatalf("the chunk on disk answered %d, want 200", res.StatusCode)
	}
	if ct := res.Header.Get("Content-Type"); !strings.Contains(ct, "javascript") {
		t.Errorf("the chunk on disk is typed %q, want JavaScript", ct)
	}
}

// The fallback the 404 must not have taken away: Dashboard puts the open document in the path, so a
// reload arrives at a route with a file extension on it that only the SPA can resolve.
func TestANavigationStillFallsBackToIndexHTML(t *testing.T) {
	h := serverOnBundle(t)
	for _, headers := range []map[string]string{
		{"Sec-Fetch-Dest": "document"},
		{"Accept": "text/html,application/xhtml+xml"}, // no fetch metadata at all
	} {
		res := get(t, h, spaBase+"works/beta/article.md", headers)
		if res.StatusCode != http.StatusOK {
			t.Errorf("a reload on %v answered %d, want the SPA", headers, res.StatusCode)
		}
		if ct := res.Header.Get("Content-Type"); !strings.Contains(ct, "text/html") {
			t.Errorf("a reload on %v answered %q, want index.html", headers, ct)
		}
	}
}

// Whatever sw.js the bundle happens to carry, the one served is the one that uninstalls itself:
// that is what clears a precaching worker left by an earlier install off this port.
func TestServiceWorkerUninstallsItself(t *testing.T) {
	h := serverOnBundle(t)
	res := get(t, h, spaBase+"sw.js", nil)

	body := make([]byte, 2048)
	n, _ := res.Body.Read(body)
	worker := string(body[:n])

	if !strings.Contains(worker, "registration.unregister()") {
		t.Errorf("sw.js does not unregister itself:\n%s", worker)
	}
	if !strings.Contains(worker, "caches.delete") {
		t.Errorf("sw.js does not drop the caches it left behind:\n%s", worker)
	}
	if strings.Contains(worker, "precaching worker") {
		t.Error("sw.js came from the bundle — the bundle's worker wins over the one that uninstalls it")
	}
	if cc := res.Header.Get("Cache-Control"); !strings.Contains(cc, "no-store") {
		t.Errorf("sw.js is Cache-Control %q — a reused worker script never runs its uninstall", cc)
	}
}

func TestWorkerDownloadPreservesMetadata(t *testing.T) {
	const disposition = `attachment; filename="archive.zip"; filename*=UTF-8''%E6%97%85.zip`
	const content = "PK\x03\x04\x00\xff"
	worker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Content-Disposition", disposition)
		io.WriteString(w, content)
	}))
	defer worker.Close()
	h := newFrontServer(emptyInstall(t), t.TempDir(), 48400, portOf(t, worker.URL), "", &plantUML{})
	res := get(t, h, "/api/files/getFile?path=%E6%97%85", nil)
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil || res.StatusCode != http.StatusOK || string(body) != content ||
		res.Header.Get("Content-Type") != "application/zip" || res.Header.Get("Content-Disposition") != disposition {
		t.Fatalf("download: %v, %d %v %q", err, res.StatusCode, res.Header, body)
	}
}

func TestFrontServerForwardsTrailers(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Trailer", "X-Part")
		io.WriteString(w, r.URL.Path)
		w.Header().Add("X-Part", "first")
		w.Header().Add("X-Part", "last")
		w.Header().Set(http.TrailerPrefix+"X-Result", "complete")
	}))
	defer upstream.Close()
	renderer := newPlantUML("", "", upstream.URL+"/render")
	front := httptest.NewServer(newFrontServer(emptyInstall(t), t.TempDir(), 48400, portOf(t, upstream.URL), "", renderer))
	defer front.Close()
	for path, want := range map[string]string{
		"/api/files/getFile": "/getFile",
		"/plantuml/svg/test": "/render/svg/test",
	} {
		t.Run(path, func(t *testing.T) {
			res, err := front.Client().Get(front.URL + path)
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			body, err := io.ReadAll(res.Body)
			if err != nil || res.StatusCode != http.StatusOK || string(body) != want ||
				!slices.Equal(res.Trailer.Values("X-Part"), []string{"first", "last"}) ||
				!slices.Equal(res.Trailer.Values("X-Result"), []string{"complete"}) {
				t.Fatalf("response: %d %q %v, %v", res.StatusCode, body, res.Trailer, err)
			}
		})
	}
}

func TestWorkerRoutesResolveServiceCredentials(t *testing.T) {
	asked := make(chan string, 1)
	worker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { asked <- r.URL.Path }))
	defer worker.Close()
	h := newFrontServer(emptyInstall(t), t.TempDir(), 48400, portOf(t, worker.URL), "", &plantUML{})
	for path, want := range map[string]string{"/api/hybridflow/boards": "/hybridflow-store-api/boards", "/api/agentic/agents": "/agentic-resources-api/agents", "/api/files/credentials": "/credentials", "/api/hybridflow-runner/options": "/hybridflow-runner/options"} {
		get(t, h, path, nil)
		if got := <-asked; got != want {
			t.Errorf("%s routed to %s, want %s", path, got, want)
		}
	}
}

func portOf(t *testing.T, rawURL string) int {
	t.Helper()
	parsed, err := url.Parse(rawURL)
	if err != nil {
		t.Fatal(err)
	}
	port, err := strconv.Atoi(parsed.Port())
	if err != nil {
		t.Fatal(err)
	}
	return port
}

// The one combination that cannot be resolved by guessing: a service to send the boards to and a
// database to serve them from are two different places to write a flow node, and picking one silently is
// how work ends up in the wrong one.
func TestAServiceAndADatabaseTogetherAreRefused(t *testing.T) {
	t.Setenv(remoteEnv, "https://boards.example.com/api/hybridflow")
	t.Setenv(databaseEnv, "postgres://hybridflow:x@127.0.0.1:5432/hybridflow")
	if _, err := boardsFromEnv(); err == nil {
		t.Fatal("both set was accepted; one of the two would have been written to silently")
	}
}

// And what a plain remote reads as, including who the work will be recorded as.
func TestARemoteIsReadWithTheLoginNameAsActor(t *testing.T) {
	t.Setenv(remoteEnv, "https://boards.example.com/api/hybridflow/")
	t.Setenv(tokenEnv, "tok")
	t.Setenv(databaseEnv, "")
	t.Setenv(actorEnv, "")
	cfg, err := boardsFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.remoteBoards() || cfg.ownBoards() {
		t.Errorf("a remote read as %+v", cfg)
	}
	if cfg.remote != "https://boards.example.com/api/hybridflow" {
		t.Errorf("the trailing slash survived: %q", cfg.remote)
	}
	if cfg.actor == "" {
		t.Error("no actor: every flow node moved from here would be recorded as the service itself")
	}
	if !strings.Contains(cfg.describe(), cfg.actor) {
		t.Errorf("the startup line %q does not say who the work will be recorded as", cfg.describe())
	}
}

func TestInvalidRemoteCanBeRepairedInDashboard(t *testing.T) {
	t.Setenv(databaseEnv, "")
	t.Setenv(remoteEnv, "invalid")
	if _, err := boardsFromEnv(); err != nil {
		t.Fatal(err)
	}
}
