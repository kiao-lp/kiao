package runnerhttp

import (
	"encoding/json"
	"io"
	"net/http"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/hybridflow-runner/turns"
)

func (s *Service) handleBrowser(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	id := access.IdentityFromRequest(r)
	if id.Source != "TURN_TOKEN" {
		http.Error(w, "Only a running turn can request browser assistance.", http.StatusForbidden)
		return
	}
	var action turns.BrowserAction
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&action) != nil || decoder.Decode(new(any)) != io.EOF || !action.Valid() {
		http.Error(w, "Invalid browser action. Check the target, message and text.", http.StatusBadRequest)
		return
	}
	result, err := s.hub.BrowserStep(r.Context(), id, action)
	if err != nil {
		http.Error(w, err.Error(), http.StatusConflict)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	_, _ = io.WriteString(w, result)
}
