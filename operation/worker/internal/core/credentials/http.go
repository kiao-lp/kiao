package credentials

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"time"

	"kiao/worker/internal/core/access"
	faults "kiao/worker/internal/core/errors"
	httpkit "kiao/worker/internal/core/http"
)

func (c *Catalog) Routes() []httpkit.Route {
	return []httpkit.Route{
		{Pattern: "GET /credentials", Handler: access.CredentialManagement(c.handle)},
		{Pattern: "PUT /credentials/{id}", Handler: access.CredentialManagement(c.handle)},
		{Pattern: "DELETE /credentials/{id}", Handler: access.CredentialManagement(c.handle)},
		{Pattern: "POST /credentials/{id}/test", Handler: access.CredentialManagement(c.handle)},
	}
}

func (c *Catalog) handle(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		reqs, manifestErr := c.requirements()
		snapshot, err := c.Store.Snapshot()
		if err != nil {
			httpkit.WriteError(w, r, err)
			return
		}
		entries := []Entry{}
		procedures := map[string]Procedure{}
		for _, req := range reqs {
			entry := snapshot.entry(req)
			entries = append(entries, entry)
			for _, id := range []string{entry.Acquire, entry.Test} {
				if p, ok := c.Procedures[id]; ok {
					procedures[id] = p
				}
			}
		}
		templates := []Entry{}
		for _, template := range c.templates() {
			entry := Entry{Requirement: template}
			if template.ID == GitPrefix {
				entry.AllowGitPush = new(false)
			}
			templates = append(templates, entry)
		}
		result := map[string]any{"entries": entries, "procedures": procedures, "templates": templates}
		if manifestErr != nil {
			result["manifestError"] = manifestErr.Error()
		}
		httpkit.WriteJSON(w, http.StatusOK, result)
		return
	}
	req, err := c.Find(r.PathValue("id"))
	if err == nil {
		switch r.Method {
		case http.MethodPut:
			var patch Patch
			d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10))
			d.DisallowUnknownFields()
			if d.Decode(&patch) != nil || d.Decode(&struct{}{}) != io.EOF {
				err = faults.Invalid("Invalid credential fields.")
			} else {
				err = c.Update(req, patch)
			}
		case http.MethodPost:
			ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
			defer cancel()
			err = c.Check(ctx, req)
		case http.MethodDelete:
			err = c.Clear(req)
		}
	}
	if err != nil {
		httpkit.WriteError(w, r, err)
		return
	}
	snapshot, err := c.Store.Snapshot()
	if err != nil {
		httpkit.WriteError(w, r, err)
		return
	}
	httpkit.WriteJSON(w, http.StatusOK, snapshot.entry(req))
}
