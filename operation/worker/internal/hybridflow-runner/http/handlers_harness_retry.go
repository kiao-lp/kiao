package runnerhttp

import (
	"encoding/json"
	"io"
	"net/http"

	"kiao/worker/internal/core/errors"
	"kiao/worker/internal/core/http"
	"kiao/worker/internal/hybridflow-runner/harnesses"
)

func (s *Service) HandleHarnessRetry(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("harness")
	if !s.harnesses.IsEnabled(name) {
		http.NotFound(w, r)
		return
	}
	if r.Method == http.MethodPut {
		var input struct {
			RetryStalledTurns *bool `json:"retryStalledTurns"`
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1024))
		if err != nil || json.Unmarshal(body, &input) != nil || input.RetryStalledTurns == nil {
			httpkit.WriteError(w, r, faults.Invalid("retryStalledTurns must be true or false"))
			return
		}
		prefs := harnesses.RetryPreferences{RetryStalledTurns: *input.RetryStalledTurns}
		if err := s.harnesses.SaveRetryPreferences(name, prefs); err != nil {
			httpkit.WriteError(w, r, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	prefs, err := s.harnesses.RetryPreferences(name)
	if err != nil {
		httpkit.WriteError(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httpkit.WriteJSON(w, http.StatusOK, prefs)
}
