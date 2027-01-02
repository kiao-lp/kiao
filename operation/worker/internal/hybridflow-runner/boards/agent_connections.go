package boards

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"

	"kiao/worker/internal/core/httpbroker"
)

// Catalogue hints belong to credential discovery. The store accepts only
// the published configuration and resolved settings in an execution record.
type connectionAgent struct {
	Archived  bool                   `json:"archived"`
	Name      string                 `json:"name"`
	Published *connectionPublication `json:"published"`
}

type connectionPublication struct {
	AgentID           string `json:"agentId"`
	Name              string `json:"name"`
	Commit            string `json:"commit"`
	DraftID           string `json:"draftId"`
	LockDigest        string `json:"lockDigest"`
	HasBrokerManifest *bool  `json:"hasBrokerManifest,omitempty"`
}

// PublishedConnections looks up current publications independently of turns.
// Cache only public descriptors, and only while their publication is installed.
func (s *HybridflowStore) PublishedConnections() func(context.Context) ([]httpbroker.ConnectionSpec, error) {
	type publication struct{ source, agent, commit, lock string }
	var mu sync.Mutex
	var cache map[publication][]httpbroker.ConnectionSpec
	return func(ctx context.Context) ([]httpbroker.ConnectionSpec, error) {
		source, _, _ := s.Endpoint("/agents")
		if source == "" {
			return nil, nil
		}
		body, err := s.requestContext(ctx, http.MethodGet, "/agents", "", nil)
		if err != nil {
			return nil, err
		}
		var list struct {
			Agents []connectionAgent `json:"agents"`
		}
		if err := json.Unmarshal(body, &list); err != nil {
			return nil, err
		}
		if list.Agents == nil {
			return nil, errors.New("invalid agent listing")
		}
		mu.Lock()
		previous := cache
		mu.Unlock()
		next := make(map[publication][]httpbroker.ConnectionSpec)
		var result []httpbroker.ConnectionSpec
		var problem error
		for _, agent := range list.Agents {
			v := agent.Published
			if agent.Archived || v == nil || v.HasBrokerManifest != nil && !*v.HasBrokerManifest {
				continue
			}
			if v.DraftID != "" || v.AgentID == "" || strings.ContainsAny(v.AgentID, "/\\") || v.AgentID == ".." || v.AgentID == "." ||
				!immutableCommit.MatchString(v.Commit) || !packageSHA256.MatchString(v.LockDigest) {
				problem = errors.New("invalid agent publication")
				continue
			}
			key := publication{source, v.AgentID, v.Commit, v.LockDigest}
			specs, cached := previous[key]
			if cached {
				next[key] = specs
			} else {
				bundle, err := s.agentPackage(ctx, v.AgentID, v.Commit)
				if err != nil {
					problem = err
					continue
				}
				version := ManagedAgentVersion{Commit: v.Commit, LockDigest: v.LockDigest}
				if _, err := verifiedBundleDigest(&version, bundle); err != nil {
					problem = err
					continue
				}
				specs, err = httpbroker.Discover(bundle.Files)
				if err != nil {
					problem = err
				} else {
					next[key] = specs
				}
			}
			name := strings.TrimSpace(v.Name)
			if name == "" {
				name = strings.TrimSpace(agent.Name)
			}
			for _, spec := range specs {
				result = append(result, spec.ForAgent(v.AgentID, name))
			}
		}
		mu.Lock()
		cache = next
		mu.Unlock()
		return result, problem
	}
}
