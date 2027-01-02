package runnerhttp

import (
	"kiao/credentialstore"
	"net/http"
	"net/http/httputil"
	"os"
	"path"
	"strings"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/core/credentials"
)

func (s *Service) HandleResourceManager(w http.ResponseWriter, r *http.Request) {
	s.proxyService(w, r, credentials.ResourceManager, "/agentic-resources-api")
}
func (s *Service) HandleHybridflowStore(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(path.Clean("/"+r.PathValue("path")), "/internal/") {
		http.NotFound(w, r)
		return
	}
	s.proxyService(w, r, credentials.Hybridflow, "/hybridflow-store-api")
}

// The browser's JWT authenticates to this worker. Use only the selected service's credential upstream.
func (s *Service) proxyService(w http.ResponseWriter, r *http.Request, id, prefix string) {
	connection := s.cfg.Connection(id)
	target, err := credentialstore.ServiceURL(connection.URL)
	if err != nil {
		http.Error(w, "Configure this service in the Credential Store.", http.StatusServiceUnavailable)
		return
	}
	actor := access.IdentityFromRequest(r).User
	if s.cfg.Config != nil && s.cfg.AuthMode == "debug" && (actor == "" || actor == "anonymous") {
		actor = os.Getenv("KIAO_HYBRIDFLOW_ACTOR")
	}
	(&httputil.ReverseProxy{Rewrite: func(p *httputil.ProxyRequest) {
		p.Out.URL.Path = strings.TrimPrefix(p.Out.URL.Path, prefix)
		if p.Out.URL.RawPath != "" {
			p.Out.URL.RawPath = strings.TrimPrefix(p.Out.URL.RawPath, prefix)
		}
		p.SetURL(target)
		if p.Out.URL.Query().Has("access_token") {
			query := p.Out.URL.Query()
			query.Del("access_token")
			p.Out.URL.RawQuery = query.Encode()
		}
		p.Out.Header.Del("Authorization")
		p.Out.Header.Del("Cookie")
		p.Out.Header.Del("X-Kiao-Actor")
		if connection.Secret != "" {
			p.Out.Header.Set("Authorization", "Bearer "+connection.Secret)
			if actor != "" {
				p.Out.Header.Set("X-Kiao-Actor", actor)
			}
		}
	}, FlushInterval: -1}).ServeHTTP(w, r)
}
