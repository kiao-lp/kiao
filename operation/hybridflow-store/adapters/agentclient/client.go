package agentclient

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httputil"
	"net/url"
	"path/filepath"
	"strings"
	"time"

	"kiao/credentialstore"
	"kiao/hybridflow-store/adapters/auth"
	"kiao/hybridflow-store/core/entities"
)

// Client reads agent identities through the resource manager's HTTP contract.
type Client struct {
	location  *credentialstore.Location
	ephemeral bool
	base      *url.URL
	token     string
	http      *http.Client
}

func New(base, token string, location *credentialstore.Location, ephemeral bool) (*Client, error) {
	parsed, err := credentialstore.ServiceURL(strings.TrimRight(base, "/"))
	if (location == nil || ephemeral) && err != nil {
		return nil, err
	}
	return &Client{location: location, ephemeral: ephemeral, base: parsed, token: token, http: &http.Client{Timeout: 30 * time.Second}}, nil
}

func (c *Client) connection() (*url.URL, string, error) {
	if c.location != nil {
		vault, err := credentialstore.Load(filepath.Join(c.location.Directory, credentialstore.Filename))
		if err != nil {
			return nil, "", err
		}
		id := credentialstore.ResourceManager
		if v, ok := vault.Get(vault.Scope(c.location.Context, id), id); ok && (!c.ephemeral || !v.Seed) {
			u, err := credentialstore.ServiceURL(v.URL)
			if err != nil {
				return nil, "", fmt.Errorf("configure the resource manager in the Credential Store")
			}
			return u, v.Secret, nil
		}
	}
	if c.base == nil {
		return nil, "", fmt.Errorf("configure the resource manager in the Credential Store")
	}
	return c.base, c.token, nil
}

func (c *Client) FindAgent(ctx context.Context, id string) (*entities.Agent, error) {
	base, token, err := c.connection()
	if err != nil {
		return nil, err
	}
	endpoint := *base
	endpoint.Path = strings.TrimRight(endpoint.Path, "/") + "/agents/" + url.PathEscape(id)
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint.String(), nil)
	if err != nil {
		return nil, err
	}
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	response, err := c.http.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotFound {
		return nil, entities.NotFoundf("agent %s", id)
	}
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("agentic-resource-manager returned %d", response.StatusCode)
	}
	var agent entities.Agent
	if err = json.NewDecoder(io.LimitReader(response.Body, 4<<20)).Decode(&agent); err != nil {
		return nil, err
	}
	return &agent, nil
}

// Proxy preserves the agent API for clients using the boards endpoint.
func (c *Client) Proxy() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		base, token, err := c.connection()
		if err != nil {
			http.Error(w, "Check the resource manager in the Credential Store.", http.StatusServiceUnavailable)
			return
		}
		proxy := httputil.NewSingleHostReverseProxy(base)
		director := proxy.Director
		proxy.Director = func(req *http.Request) {
			director(req)
			if c.location != nil || token != "" {
				req.Header.Del("Authorization")
				req.Header.Del("Cookie")
			}
			req.Header.Del(auth.ActorHeader)
			if token != "" {
				req.Header.Set("Authorization", "Bearer "+token)
				if actor := auth.From(req.Context()).User; actor != "" {
					req.Header.Set(auth.ActorHeader, actor)
				}
			}
		}
		proxy.ServeHTTP(w, r)
	})
}
