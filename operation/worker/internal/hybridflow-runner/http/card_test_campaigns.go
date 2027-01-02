package runnerhttp

import (
	"context"
	"net/http"
	"strconv"

	"kiao/worker/internal/core/access"
	httpkit "kiao/worker/internal/core/http"
	"kiao/worker/internal/hybridflow-runner/playback"
)

func (s *Service) cardTestCampaignRoutes() []httpkit.Route {
	const card = "/hybridflow-runner/boards/{handle}/flow-nodes/{id}"
	return []httpkit.Route{
		{Pattern: "GET " + card + "/test-campaigns", Handler: s.handleCardTestCampaign},
		{Pattern: "POST " + card + "/test-campaigns", Handler: s.handleCardTestCampaign},
		{Pattern: "GET " + card + "/test-campaigns/{campaign}", Handler: s.handleReadCardTestCampaign},
		{Pattern: "GET " + card + "/test-attempts/{attempt}", Handler: s.handleReadCardTestAttempt},
		{Pattern: "POST " + card + "/test-comparison", Handler: s.handleCompareCardTests},
	}
}

func (s *Service) cardTestResponse(w http.ResponseWriter, r *http.Request, status int,
	call func(*playback.ChainRunner, access.Identity, string, string) (any, error)) {
	w.Header().Set("Cache-Control", "no-store")
	if s.chainRunner == nil {
		httpkit.WriteError(w, r, &httpkit.HTTPError{Status: http.StatusServiceUnavailable, Msg: playback.ErrNoChainRunner.Error()})
		return
	}
	result, err := call(s.chainRunner, access.IdentityFromRequest(r), r.PathValue("handle"), r.PathValue("id"))
	if err != nil {
		httpkit.WriteError(w, r, err)
		return
	}
	httpkit.WriteJSON(w, status, result)
}

func (s *Service) cardTestWorkerContext() context.Context {
	s.heartbeatMu.Lock()
	defer s.heartbeatMu.Unlock()
	if s.workerContext != nil {
		return s.workerContext
	}
	return context.Background()
}

func (s *Service) handleCardTestCampaign(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		var body playback.CardTestCampaignRequest
		if !decodeCardTestRequest(w, r, &body) {
			return
		}
		s.cardTestResponse(w, r, http.StatusAccepted, func(runner *playback.ChainRunner, owner access.Identity, handle, id string) (any, error) {
			return runner.StartCardTestCampaign(r.Context(), s.cardTestWorkerContext(), owner, handle, id, body)
		})
		return
	}
	var before int64
	if raw := r.URL.Query().Get("before"); raw != "" {
		var err error
		before, err = strconv.ParseInt(raw, 10, 64)
		if err != nil || before <= 0 {
			httpkit.WriteError(w, r, &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: "Invalid campaign cursor."})
			return
		}
	}
	s.cardTestResponse(w, r, http.StatusOK, func(runner *playback.ChainRunner, owner access.Identity, handle, id string) (any, error) {
		return runner.CardTestHistory(r.Context(), owner.User, handle, id, before)
	})
}

func (s *Service) handleReadCardTestCampaign(w http.ResponseWriter, r *http.Request) {
	s.cardTestResponse(w, r, http.StatusOK, func(runner *playback.ChainRunner, owner access.Identity, handle, id string) (any, error) {
		return runner.CardTestCampaign(r.Context(), owner.User, handle, id, r.PathValue("campaign"))
	})
}

func (s *Service) handleReadCardTestAttempt(w http.ResponseWriter, r *http.Request) {
	s.cardTestResponse(w, r, http.StatusOK, func(runner *playback.ChainRunner, owner access.Identity, handle, id string) (any, error) {
		return runner.ReadCardTestAttempt(r.Context(), owner.User, handle, id, r.PathValue("attempt"))
	})
}

func (s *Service) handleCompareCardTests(w http.ResponseWriter, r *http.Request) {
	var body playback.CardTestComparisonRequest
	if !decodeCardTestRequest(w, r, &body) {
		return
	}
	s.cardTestResponse(w, r, http.StatusOK, func(runner *playback.ChainRunner, owner access.Identity, handle, id string) (any, error) {
		return runner.CompareCardTests(r.Context(), owner.User, handle, id, body)
	})
}
