package runnerhttp

import (
	"encoding/json"
	"net/http"

	"kiao/worker/internal/core/access"
	httpkit "kiao/worker/internal/core/http"
	"kiao/worker/internal/hybridflow-runner/playback"
)

func (s *Service) handleCardTest(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if s.chainRunner == nil {
		httpkit.WriteError(w, r, &httpkit.HTTPError{Status: http.StatusServiceUnavailable, Msg: playback.ErrNoChainRunner.Error()})
		return
	}
	owner := access.IdentityFromRequest(r)
	handle, card, test := r.PathValue("handle"), r.PathValue("id"), r.PathValue("test")
	var result any
	var err error
	status := http.StatusOK
	switch r.Method {
	case http.MethodGet:
		result, err = s.chainRunner.ViewCardTest(r.Context(), owner.User, handle, card, test)
	case http.MethodPost:
		var body struct {
			Revision         int64   `json:"revision,omitempty"`
			ContainerProfile *string `json:"containerProfile,omitempty"`
		}
		if !decodeCardTestRequest(w, r, &body) {
			return
		}
		result, err = s.chainRunner.StartCardTest(r.Context(), s.cardTestWorkerContext(), owner, handle, card, test, body.Revision, body.ContainerProfile)
		status = http.StatusAccepted
	case http.MethodPatch:
		var body struct {
			AttemptID string `json:"attemptId"`
			Verdict   string `json:"verdict"`
			Note      string `json:"note,omitempty"`
		}
		if !decodeCardTestRequest(w, r, &body) {
			return
		}
		result, err = s.chainRunner.ReviewCardTest(r.Context(), owner, handle, card, test, body.AttemptID,
			playback.CardTestReview{Verdict: body.Verdict, Note: body.Note})
	}
	if err != nil {
		httpkit.WriteError(w, r, err)
		return
	}
	httpkit.WriteJSON(w, status, result)
}

func decodeCardTestRequest(w http.ResponseWriter, r *http.Request, body any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(body); err != nil {
		httpkit.WriteError(w, r, &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: "Invalid card test request: " + err.Error()})
		return false
	}
	return true
}
