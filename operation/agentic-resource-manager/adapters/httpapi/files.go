package httpapi

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path"
	"strconv"

	"kiao/agentic-resource-manager/core/entities"
)

func (a API) registerFileRoutes(mux *http.ServeMux) {
	const files = "/agentic-resources/{name}/files/"
	mux.HandleFunc("GET "+files+"list", func(w http.ResponseWriter, r *http.Request) {
		entries, err := a.Resources.ListFiles(r.Context(), r.PathValue("name"), r.URL.Query().Get("path"))
		respond(w, r, http.StatusOK, entries, err)
	})
	mux.HandleFunc("GET "+files+"info", func(w http.ResponseWriter, r *http.Request) {
		entry, err := a.Resources.FileInfo(r.Context(), r.PathValue("name"), r.URL.Query().Get("path"))
		respond(w, r, http.StatusOK, entry, err)
	})
	mux.HandleFunc("GET "+files+"getFile", a.serveFile)
	mux.HandleFunc("PUT "+files+"update", a.updateFile)
}

func fileETag(w http.ResponseWriter, tag string) {
	w.Header().Set("ETag", tag)
	w.Header().Set("Access-Control-Expose-Headers", "ETag")
}

func (a API) serveFile(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query().Get("path")
	file, err := a.Resources.OpenFile(r.Context(), r.PathValue("name"), p)
	if err != nil {
		respond(w, r, 0, nil, err)
		return
	}
	defer file.Close()
	if r.URL.Query().Get("revision") == "1" {
		hash := sha256.New()
		if _, err = io.Copy(hash, file); err == nil {
			_, err = file.Seek(0, io.SeekStart)
		}
		if err != nil {
			respond(w, r, 0, nil, err)
			return
		}
		fileETag(w, fmt.Sprintf(`"%x"`, hash.Sum(nil)))
	}
	w.Header().Set("Cache-Control", "no-cache")
	// A source document opened directly must not run scripts on the Dashboard origin.
	w.Header().Set("Content-Security-Policy", "sandbox")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(w, r, path.Base(p), file.ModTime, file)
}

func (a API) updateFile(w http.ResponseWriter, r *http.Request) {
	// Allow room for the multipart envelope in addition to the source size limit.
	r.Body = http.MaxBytesReader(w, r.Body, entities.MaxResourceFileBytes+(64<<10))
	part, _, err := r.FormFile("file")
	if err != nil {
		respond(w, r, 0, nil, entities.Invalidf("expected multipart file: %s", err))
		return
	}
	defer part.Close()
	data, err := io.ReadAll(part)
	if err != nil {
		respond(w, r, 0, nil, entities.Invalidf("could not read resource file: %s", err))
		return
	}
	file := entities.ResourceFile{Path: r.URL.Query().Get("path"), Content: string(data), Revision: r.Header.Get("If-Match")}
	err = a.Resources.Write(r.Context(), r.PathValue("name"), file)
	if errors.Is(err, entities.ErrFileRevision) {
		http.Error(w, entities.ErrFileRevision.Error(), http.StatusPreconditionFailed)
		return
	}
	if err != nil {
		respond(w, r, 0, nil, err)
		return
	}
	fileETag(w, strconv.Quote(file.Versioned().Revision))
	w.WriteHeader(http.StatusNoContent)
}
