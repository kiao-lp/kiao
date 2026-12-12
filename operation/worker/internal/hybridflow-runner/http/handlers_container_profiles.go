package runnerhttp

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/http"
)

func (s *Service) handleContainerProfiles(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("view") == "details" {
		access.CredentialManagement(s.manageContainerProfiles)(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	ids, err := s.cfg.Containers.ListForHarness(r.URL.Query().Get("harness"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	httpkit.WriteJSON(w, http.StatusOK, ids)
}

func (s *Service) manageContainerProfiles(w http.ResponseWriter, r *http.Request) {
	store := s.cfg.Containers
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		entries, err := store.ProfileEntries()
		if err != nil {
			writeContainerProfileError(w, r, err)
			return
		}
		httpkit.WriteJSON(w, http.StatusOK, map[string]any{"profiles": entries})
		return
	}

	id := r.PathValue("containerProfile")
	var expected *string
	if r.Method != http.MethodPost {
		revision, ok := requireProfileRevision(w, r)
		if !ok {
			return
		}
		expected = &revision
	}
	if r.Method == http.MethodDelete {
		if err := store.DeleteProfile(id, *expected); err != nil {
			writeContainerProfileError(w, r, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}

	var profile containerexec.Profile
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	decoder.UseNumber()
	decoder.DisallowUnknownFields()
	if decoder.Decode(&profile) != nil || decoder.Decode(&struct{}{}) != io.EOF {
		httpkit.WriteText(w, http.StatusBadRequest, "Enter one execution profile with known fields.")
		return
	}
	if expected != nil && id != profile.ID {
		httpkit.WriteText(w, http.StatusBadRequest, "The profile ID must match the URL.")
		return
	}
	entry, err := store.SaveProfile(profile, expected)
	if err != nil {
		writeContainerProfileError(w, r, err)
		return
	}
	status := http.StatusOK
	if expected == nil {
		status = http.StatusCreated
	}
	httpkit.WriteJSON(w, status, entry)
}

func requireProfileRevision(w http.ResponseWriter, r *http.Request) (string, bool) {
	match := r.Header.Get("If-Match")
	if match == "" {
		httpkit.WriteText(w, http.StatusPreconditionRequired, "Provide the profile revision in If-Match.")
		return "", false
	}
	revision, err := strconv.Unquote(match)
	if err != nil || revision == "" || strconv.Quote(revision) != match {
		httpkit.WriteText(w, http.StatusBadRequest, "Provide one quoted profile revision in If-Match.")
		return "", false
	}
	return revision, true
}

func writeContainerProfileError(w http.ResponseWriter, r *http.Request, err error) {
	var validation *containerexec.ProfileValidationError
	switch {
	case errors.As(err, &validation):
		httpkit.WriteJSON(w, http.StatusBadRequest, map[string]string{"field": validation.Field, "error": validation.Error()})
	case errors.Is(err, containerexec.ErrProfileExists):
		httpkit.WriteJSON(w, http.StatusConflict, map[string]string{"field": "id", "error": err.Error()})
	case errors.Is(err, containerexec.ErrProfileNotFound):
		httpkit.WriteText(w, http.StatusNotFound, err.Error())
	case errors.Is(err, containerexec.ErrProfileChanged):
		httpkit.WriteText(w, http.StatusPreconditionFailed, err.Error())
	case errors.Is(err, containerexec.ErrProfilesUnavailable), errors.Is(err, containerexec.ErrProfileDocument):
		httpkit.WriteText(w, http.StatusServiceUnavailable, err.Error())
	default:
		httpkit.WriteError(w, r, err)
	}
}
