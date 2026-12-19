package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"kiao/agentic-resource-manager/core/entities"
	"kiao/agentic-resource-manager/core/services"
	"kiao/agentic-resource-manager/lib/diagnostic"
)

type API struct {
	Agents    *services.Agents
	Resources *services.AgenticResources
}

// Published MCP packages can still send these fields. They never set execution preferences.
type legacyAgentFields struct {
	Harness   *entities.Harness `json:"harness"`
	Model     *string           `json:"model"`
	Effort    *string           `json:"effort"`
	ProfileID *string           `json:"profileId"`
}

func (f legacyAgentFields) present() bool {
	return f.Harness != nil || f.Model != nil || f.Effort != nil || f.ProfileID != nil
}

func (a API) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /agents", func(w http.ResponseWriter, r *http.Request) {
		result, err := a.Agents.List(r.Context())
		respond(w, r, http.StatusOK, map[string]any{"agents": result}, err)
	})
	mux.HandleFunc("POST /agents", func(w http.ResponseWriter, r *http.Request) {
		request, err := decode[struct {
			services.NewAgentRequest
			legacyAgentFields
		}](r)
		if err != nil {
			respond(w, r, 0, nil, err)
			return
		}
		if request.Harnesses == nil && request.Harness != nil && strings.TrimSpace(string(*request.Harness)) != "" {
			request.Harnesses = []entities.Harness{*request.Harness}
		}
		result, err := a.Agents.Create(r.Context(), request.NewAgentRequest, "")
		respond(w, r, http.StatusCreated, result, err)
	})
	mux.HandleFunc("POST /agents/inspect-repository", func(w http.ResponseWriter, r *http.Request) {
		request, err := decode[struct {
			Repository string `json:"repository"`
		}](r)
		if err != nil {
			respond(w, r, 0, nil, err)
			return
		}
		agent, err := a.Agents.InspectRepository(r.Context(), request.Repository)
		respond(w, r, http.StatusOK, map[string]any{"agent": agent}, err)
	})
	mux.HandleFunc("GET /agents/{id}", func(w http.ResponseWriter, r *http.Request) {
		result, err := a.Agents.Find(r.Context(), r.PathValue("id"))
		respond(w, r, http.StatusOK, result, err)
	})
	mux.HandleFunc("PATCH /agents/{id}", func(w http.ResponseWriter, r *http.Request) {
		request, err := decode[struct {
			entities.AgentPatch
			legacyAgentFields
		}](r)
		if err != nil {
			respond(w, r, 0, nil, err)
			return
		}
		revision, err := revisionOf(r)
		if err != nil {
			respond(w, r, 0, nil, err)
			return
		}
		if request.AgentPatch.Empty() && request.legacyAgentFields.present() {
			respond(w, r, 0, nil, entities.Invalidf("Use harnesses to edit compatibility. Choose execution settings on the task or conversation."))
			return
		}
		result, err := a.Agents.Patch(r.Context(), r.PathValue("id"), request.AgentPatch, revision, "")
		respond(w, r, http.StatusOK, result, err)
	})
	mux.HandleFunc("POST /agents/{id}/publish", func(w http.ResponseWriter, r *http.Request) {
		revision, err := revisionOf(r)
		if err != nil {
			respond(w, r, 0, nil, err)
			return
		}
		request, err := decode[struct {
			Confirmation string               `json:"confirmation"`
			Bump         entities.ReleaseBump `json:"bump"`
		}](r, true)
		if err != nil {
			respond(w, r, 0, nil, err)
			return
		}
		result, err := a.Agents.Publish(r.Context(), r.PathValue("id"), revision, "", request.Confirmation, request.Bump)
		respond(w, r, http.StatusCreated, result, err)
	})
	mux.HandleFunc("GET /agents/{id}/versions", func(w http.ResponseWriter, r *http.Request) {
		result, err := a.Agents.Versions(r.Context(), r.PathValue("id"))
		respond(w, r, http.StatusOK, map[string]any{"versions": result}, err)
	})
	mux.HandleFunc("GET /agents/{id}/remote", func(w http.ResponseWriter, r *http.Request) {
		result, err := a.Agents.Remote(r.Context(), r.PathValue("id"))
		respond(w, r, http.StatusOK, result, err)
	})
	mux.HandleFunc("POST /agents/{id}/pull", func(w http.ResponseWriter, r *http.Request) {
		result, err := a.Agents.Pull(r.Context(), r.PathValue("id"))
		respond(w, r, http.StatusOK, result, err)
	})
	mux.HandleFunc("GET /agents/{id}/deletion", func(w http.ResponseWriter, r *http.Request) {
		result, err := a.Agents.DeletionStatus(r.Context(), r.PathValue("id"))
		respond(w, r, http.StatusOK, result, err)
	})
	mux.HandleFunc("DELETE /agents/{id}", func(w http.ResponseWriter, r *http.Request) {
		err := a.Agents.Delete(r.Context(), r.PathValue("id"), r.URL.Query().Get("confirmation"), "")
		respond(w, r, http.StatusNoContent, nil, err)
	})
	mux.HandleFunc("GET /agents/{id}/packages/{commit}", func(w http.ResponseWriter, r *http.Request) {
		result, err := a.Resources.Package(r.Context(), r.PathValue("id"), r.PathValue("commit"))
		respond(w, r, http.StatusOK, result, err)
	})
	mux.HandleFunc("POST /agents/{id}/packages/{commit}/prepare", func(w http.ResponseWriter, r *http.Request) {
		_, err := a.Resources.Package(r.Context(), r.PathValue("id"), r.PathValue("commit"))
		respond(w, r, http.StatusNoContent, nil, err)
	})
	mux.HandleFunc("DELETE /agents/{id}/packages/{commit}/problem", func(w http.ResponseWriter, r *http.Request) {
		err := a.Resources.ClearPackageProblem(r.Context(), r.PathValue("id"), r.PathValue("commit"))
		respond(w, r, http.StatusNoContent, nil, err)
	})
	mux.HandleFunc("POST /agents/{id}/packages/draft", func(w http.ResponseWriter, r *http.Request) {
		result, err := a.Resources.DraftPackage(r.Context(), r.PathValue("id"))
		respond(w, r, http.StatusOK, result, err)
	})
	for path, kind := range map[string]entities.AgentDependencyKind{
		"/agents/{id}/agents": entities.AgentDependencyAgent,
		"/agents/{id}/skills": entities.AgentSkill,
		"/agents/{id}/mcp":    entities.AgentMCP,
	} {
		mux.HandleFunc("GET "+path, func(w http.ResponseWriter, r *http.Request) {
			result, err := a.Resources.Dependencies(r.Context(), r.PathValue("id"), kind)
			respond(w, r, http.StatusOK, result, err)
		})
		setLink := func(w http.ResponseWriter, r *http.Request) {
			linked := r.Method == http.MethodPut
			var local bool
			if linked {
				request, err := decode[struct {
					Local bool `json:"local"`
				}](r, true)
				if err != nil {
					respond(w, r, 0, nil, err)
					return
				}
				local = request.Local
			}
			err := a.Resources.SetDependency(r.Context(), r.PathValue("id"), kind, r.PathValue("name"), linked, local)
			respond(w, r, http.StatusNoContent, nil, err)
		}
		mux.HandleFunc("PUT "+path+"/{name}", setLink)
		mux.HandleFunc("DELETE "+path+"/{name}", setLink)
	}
	mux.HandleFunc("GET /agentic-resources", func(w http.ResponseWriter, r *http.Request) {
		result, err := a.Resources.List(r.Context())
		if r.URL.Query().Get("view") == "editor" {
			for i := range result {
				result[i].Files = nil
			}
		}
		respond(w, r, http.StatusOK, result, err)
	})
	mux.HandleFunc("GET /agentic-resources/{name}", func(w http.ResponseWriter, r *http.Request) {
		result, err := a.Resources.Find(r.Context(), r.PathValue("name"))
		if result != nil && r.URL.Query().Get("view") == "editor" {
			result.Files = nil
		}
		respond(w, r, http.StatusOK, result, err)
	})
	mux.HandleFunc("GET /agentic-resources/{name}/dependencies", func(w http.ResponseWriter, r *http.Request) {
		result, err := a.Resources.ManagedDependencies(r.Context(), r.PathValue("name"))
		respond(w, r, http.StatusOK, result, err)
	})
	a.registerFileRoutes(mux)
	mux.HandleFunc("GET /agentic-resources/{name}/file", func(w http.ResponseWriter, r *http.Request) {
		result, err := a.Resources.Read(r.Context(), r.PathValue("name"), r.URL.Query().Get("path"))
		respond(w, r, http.StatusOK, result, err)
	})
	mux.HandleFunc("PUT /agentic-resources/{name}/file", func(w http.ResponseWriter, r *http.Request) {
		file, err := decode[entities.ResourceFile](r)
		if err == nil {
			err = a.Resources.Write(r.Context(), r.PathValue("name"), file)
		}
		respond(w, r, http.StatusOK, file.Versioned(), err)
	})
	mux.HandleFunc("POST /agentic-resources/{name}/file", func(w http.ResponseWriter, r *http.Request) {
		file, err := decode[entities.ResourceFile](r)
		if err == nil {
			err = a.Resources.Create(r.Context(), r.PathValue("name"), file)
		}
		respond(w, r, http.StatusCreated, file.Versioned(), err)
	})
	mux.HandleFunc("PATCH /agentic-resources/{name}/file", func(w http.ResponseWriter, r *http.Request) {
		move, err := decode[struct {
			Path        string `json:"path"`
			Destination string `json:"destination"`
			Revision    string `json:"revision"`
		}](r)
		if err == nil {
			err = a.Resources.Move(r.Context(), r.PathValue("name"), move.Path, move.Destination, move.Revision)
		}
		respond(w, r, http.StatusNoContent, nil, err)
	})
	mux.HandleFunc("DELETE /agentic-resources/{name}/file", func(w http.ResponseWriter, r *http.Request) {
		err := a.Resources.Delete(r.Context(), r.PathValue("name"), r.URL.Query().Get("path"), r.URL.Query().Get("revision"))
		respond(w, r, http.StatusNoContent, nil, err)
	})
	mux.HandleFunc("POST /agentic-resources/{name}/{operation}", func(w http.ResponseWriter, r *http.Request) {
		request, err := decode[struct {
			Message      string               `json:"message"`
			Confirmation string               `json:"confirmation"`
			Bump         entities.ReleaseBump `json:"bump"`
		}](r)
		if err == nil {
			err = a.Resources.Operate(r.Context(), r.PathValue("name"), r.PathValue("operation"), request.Message, request.Confirmation, request.Bump)
		}
		respond(w, r, http.StatusNoContent, nil, err)
	})
	return mux
}

func decode[T any](r *http.Request, optional ...bool) (T, error) {
	var result T
	decoder := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 4<<20))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&result); err != nil {
		if err == io.EOF && len(optional) > 0 && optional[0] {
			return result, nil
		}
		return result, entities.Invalidf("request body: %s", err)
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return result, entities.Invalidf("request must contain one JSON value")
	}
	return result, nil
}

func revisionOf(r *http.Request) (*int64, error) {
	raw := strings.Trim(r.Header.Get("If-Match"), `"`)
	if raw == "" {
		return nil, nil
	}
	revision, err := strconv.ParseInt(raw, 10, 64)
	if err != nil {
		return nil, entities.Invalidf("invalid If-Match revision")
	}
	return &revision, nil
}

func respond(w http.ResponseWriter, r *http.Request, status int, value any, err error) {
	if err != nil {
		switch {
		case errors.Is(err, entities.ErrNotFound):
			status = http.StatusNotFound
		case errors.Is(err, entities.ErrInvalid):
			status = http.StatusBadRequest
		case errors.Is(err, entities.ErrConflict), errors.Is(err, entities.ErrAgentNameTaken):
			status = http.StatusConflict
		default:
			status = http.StatusInternalServerError
		}
		if status >= 500 {
			slog.Error("resource request failed", "path", r.URL.Path, "error", err, "cause", errors.Unwrap(err))
		}
		answer := map[string]any{"error": errorMessage(err, status)}
		var confirmation *entities.PushConfirmation
		if errors.As(err, &confirmation) {
			answer["pushConfirmation"] = confirmation
		}
		value = answer
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if value != nil {
		if err := json.NewEncoder(w).Encode(value); err != nil {
			slog.Warn("response failed", "error", err)
		}
	}
}

func errorMessage(err error, status int) string {
	var operation *entities.OperationError
	switch {
	case errors.As(err, &operation):
		return operation.Message
	case status < 500:
		return err.Error()
	}
	if message := diagnostic.Filesystem(err); message != "" {
		return message
	}
	return "The resource manager encountered an unexpected error. Check its service log for this request."
}

func CORS(origins []string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		for _, origin := range origins {
			if origin != "" && r.Header.Get("Origin") == origin {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Vary", "Origin")
				w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, If-Match")
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS")
			}
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		defer func() {
			if recovered := recover(); recovered != nil {
				respond(w, r, 0, nil, fmt.Errorf("panic: %v", recovered))
			}
		}()
		next.ServeHTTP(w, r)
	})
}
