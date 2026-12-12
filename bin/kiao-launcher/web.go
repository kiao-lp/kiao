package main

import (
	"encoding/json"
	"fmt"
	"mime"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Serve the SPA and origin-relative APIs with the image's nginx routing;
// render PlantUML locally.
const spaBase = "/dashboard/"

// Override bundled sw.js to evict service workers left on this origin by earlier
// installs or the image. Their precached bundles can reference chunks absent here.
// The SPA is built with VITE_NO_SERVICE_WORKER; this script unregisters the old
// worker, clears its caches and reloads controlled pages.
const selfDestroyingServiceWorker = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    self.registration.unregister()
      .then(() => self.caches.keys())
      .then((names) => Promise.all(names.map((name) => self.caches.delete(name))))
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((clients) => clients.forEach((client) => client.navigate(client.url)))
  );
});
`

// Local requests must bypass environment proxies.
var loopbackTransport = &http.Transport{
	Proxy:               nil,
	DialContext:         (&net.Dialer{Timeout: 5 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
	MaxIdleConnsPerHost: 32,
	// No response-header timeout: store-wide operations may take a long time.
	// Let the service's own timeouts produce a reportable failure.
	IdleConnTimeout: 90 * time.Second,
}

func init() {
	// System MIME tables can override Go's defaults; wrong types prevent module loading.
	mime.AddExtensionType(".mjs", "application/javascript")
	mime.AddExtensionType(".webmanifest", "application/manifest+json")
	mime.AddExtensionType(".ttf", "font/ttf")
}

type frontServer struct {
	webDir     string
	root       string
	webPort    int
	workerPort int
	boards     string
	proxy      *httputil.ReverseProxy
	plantuml   *plantUML
}

func newFrontServer(installDir, root string, webPort, workerPort int, boards string, renderer *plantUML) http.Handler {
	if u, err := url.Parse(boards); err != nil || u.Hostname() == "" || (u.Scheme != "https" && u.Scheme != "http") || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		boards = ""
	}
	backend := &url.URL{Scheme: "http", Host: fmt.Sprintf("127.0.0.1:%d", workerPort)}
	s := &frontServer{
		webDir:     filepath.Join(installDir, "web"),
		root:       root,
		webPort:    webPort,
		workerPort: workerPort,
		boards:     boards,
		plantuml:   renderer,
		proxy: &httputil.ReverseProxy{
			Director: func(r *http.Request) {
				r.URL.Scheme, r.URL.Host = backend.Scheme, backend.Host
				r.URL.Path = backendPath(r.URL.Path)
				if r.URL.RawPath != "" {
					r.URL.RawPath = backendPath(r.URL.RawPath)
				}
				r.Host = backend.Host
			},
			Transport: loopbackTransport,
			// Stream turns without buffering.
			FlushInterval: -1,
			ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
				http.Error(w, "the worker is not answering: "+err.Error(), http.StatusBadGateway)
			},
		},
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", s.handleHealth)
	// Override any bundled sw.js, including when the bundle has none.
	mux.HandleFunc(spaBase+"sw.js", s.handleServiceWorker)
	mux.HandleFunc(spaBase, s.handleSPA)
	mux.Handle("/api/", s.proxy)
	mux.HandleFunc("/plantuml/", renderer.handle)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" || r.URL.Path == "/dashboard" {
			http.Redirect(w, r, spaBase, http.StatusFound)
			return
		}
		http.NotFound(w, r)
	})
	return mux
}

func (s *frontServer) handleHealth(w http.ResponseWriter, r *http.Request) {
	// --list and instance reuse use root to verify that a remembered port still serves this store.
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"service":    "kiao",
		"root":       s.root,
		"webPort":    s.webPort,
		"workerPort": s.workerPort,
		"boards":     s.boards,
		"pid":        os.Getpid(),
		"version":    version,
	})
}

func (s *frontServer) handleServiceWorker(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	// Force refetch so a previous worker gets the chance to uninstall itself.
	w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
	w.Header().Set("Service-Worker-Allowed", spaBase)
	fmt.Fprint(w, selfDestroyingServiceWorker)
}

// handleSPA falls back to index.html only for navigation: Dashboard document
// paths belong to the SPA and must survive reloads.
func (s *frontServer) handleSPA(w http.ResponseWriter, r *http.Request) {
	rel := strings.TrimPrefix(r.URL.Path, spaBase)
	// Clean before joining to prevent network paths containing ".." from escaping webDir.
	file := filepath.Join(s.webDir, filepath.Clean("/"+rel))

	// Reinstall can replace the bundle under the same filenames.
	w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")

	if info, err := os.Stat(file); err == nil && !info.IsDir() {
		http.ServeFile(w, r, file)
		return
	}
	// Missing assets must return 404, not HTML masquerading as a JavaScript chunk.
	if !isNavigation(r) {
		http.NotFound(w, r)
		return
	}
	http.ServeFile(w, r, filepath.Join(s.webDir, "index.html"))
}

// Document extensions cannot identify navigation: Dashboard routes include the
// opened file's extension. Prefer fetch metadata, falling back to Accept.
func isNavigation(r *http.Request) bool {
	if dest := r.Header.Get("Sec-Fetch-Dest"); dest != "" {
		return dest == "document" || dest == "iframe" || dest == "frame"
	}
	return strings.Contains(r.Header.Get("Accept"), "text/html")
}

// Map the SPA's API paths to worker routes, including legacy agent aliases.
func backendPath(p string) string {
	switch {
	case p == "/api/files":
		return "/"
	case strings.HasPrefix(p, "/api/files/"):
		return strings.TrimPrefix(p, "/api/files")
	case strings.HasPrefix(p, "/api/ws/"):
		return "/ws/" + strings.TrimPrefix(p, "/api/ws/")
	case strings.HasPrefix(p, "/api/hybridflow-runner"):
		return "/hybridflow-runner" + strings.TrimPrefix(p, "/api/hybridflow-runner")
	case p == "/api/hybridflow" || strings.HasPrefix(p, "/api/hybridflow/"):
		return "/hybridflow-store-api/" + strings.TrimPrefix(strings.TrimPrefix(p, "/api/hybridflow"), "/")
	case p == "/api/agentic" || strings.HasPrefix(p, "/api/agentic/"):
		return "/agentic-resources-api/" + strings.TrimPrefix(strings.TrimPrefix(p, "/api/agentic"), "/")
	case strings.HasPrefix(p, "/api/harnesses"):
		return "/harnesses" + strings.TrimPrefix(p, "/api/harnesses")
	case strings.HasPrefix(p, "/api/claude"):
		return "/claude" + strings.TrimPrefix(p, "/api/claude")
	}
	return p
}
