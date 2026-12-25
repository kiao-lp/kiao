package credentials

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"kiao/credentialstore"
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
		snapshot, err := c.Store.Snapshot()
		if err != nil {
			httpkit.WriteError(w, r, err)
			return
		}
		discover := r.URL.Query().Get("local") != "true"
		inventory := c.inventory(r.Context(), snapshot, discover)
		reqs := append(c.builtInRequirements(), inventory.Entries...)
		manifest, manifestErr := c.Store.ProjectManifest()
		for _, declaration := range manifest.Credentials {
			req := declaration.requirement(manifest.ProjectID)
			req.Requesters = []Requester{{Kind: "project", Name: filepath.Base(c.Store.Location().Root)}}
			reqs = append(reqs, req)
		}
		entries := []Entry{}
		procedures := map[string]Procedure{}
		for _, req := range reqs {
			if req.Demand == "" {
				req.Demand = Declared
			}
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
		available := []Entry{}
		for _, option := range inventory.Available {
			available = append(available, Entry{Requirement: option})
		}
		result := map[string]any{"procedures": procedures, "available": available}
		if len(inventory.Warnings) > 0 {
			result["discoveryWarnings"] = inventory.Warnings
		}
		if c.Connections != nil {
			managed, families, err := c.Connections.List(r.Context(), snapshot, discover)
			for _, entry := range managed {
				if entry.Test != "" {
					procedures[entry.Test] = Procedure{ID: entry.Test, Kind: "test"}
				}
			}
			entries = append(entries, managed...)
			templates = append(templates, families...)
			if err != nil {
				result["connectionError"] = "Some managed connections could not be listed. Check the resource manager and the published packages in Agentic resources, then retry."
			}
		}
		slices.SortStableFunc(entries, func(a, b Entry) int { return strings.Compare(a.Name, b.Name) })
		result["entries"], result["templates"] = entries, templates
		if manifestErr != nil {
			result["manifestError"] = manifestErr.Error()
		}
		httpkit.WriteJSON(w, http.StatusOK, result)
		return
	}
	id := r.PathValue("id")
	var patch *Patch
	if r.Method == http.MethodPut {
		patch = new(Patch)
		d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10))
		d.DisallowUnknownFields()
		if d.Decode(patch) != nil || d.Decode(&struct{}{}) != io.EOF {
			httpkit.WriteError(w, r, faults.Invalid("Invalid credential fields."))
			return
		}
	}
	if c.Connections != nil && strings.HasPrefix(id, credentialstore.HTTPBrokerPrefix) {
		var entry Entry
		var err error
		if r.Method == http.MethodPost {
			ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
			defer cancel()
			entry, err = c.Connections.Test(ctx, id)
		} else {
			entry, err = c.Connections.Change(r.Context(), id, patch)
		}
		if err != nil {
			httpkit.WriteError(w, r, err)
			return
		}
		httpkit.WriteJSON(w, http.StatusOK, entry)
		return
	}
	req, err := c.Find(id)
	if err == nil {
		switch r.Method {
		case http.MethodPut:
			err = c.Update(req, *patch)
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
