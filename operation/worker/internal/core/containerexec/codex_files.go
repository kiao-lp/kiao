package containerexec

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
)

// The packaged files MCP speaks the worker's file API. Serve its supported
// routes under the payload UID, with a rooted descriptor for each actual mount.
// Nothing here forwards a request, follows a host symlink or executes a command.
type containerFiles struct {
	token  string
	cwd    fileMount
	mounts map[string]fileMount
}

type fileMount struct {
	root     *os.Root
	writable bool
}

func newContainerFiles(dir string, mounts []resolvedMount, token string) (*containerFiles, error) {
	f := &containerFiles{token: token, mounts: map[string]fileMount{}}
	// A task inside a mount addresses its files relative to the same directory as Codex.
	for _, m := range mounts {
		if inside(m.Target, dir) {
			root, err := os.OpenRoot(dir)
			if err != nil {
				return nil, err
			}
			f.cwd = fileMount{root, m.Access == "rw"}
			return f, nil
		}
	}
	for _, m := range mounts {
		root, err := os.OpenRoot(m.Target)
		if err != nil {
			f.close()
			return nil, err
		}
		f.mounts[filepath.Base(m.Target)] = fileMount{root, m.Access == "rw"}
	}
	return f, nil
}
func (f *containerFiles) close() {
	if f.cwd.root != nil {
		f.cwd.root.Close()
	}
	for _, m := range f.mounts {
		m.root.Close()
	}
}

type mountFile struct {
	Path         string `json:"path"`
	IsDirectory  bool   `json:"isDirectory"`
	Size         int64  `json:"size"`
	LastModified int64  `json:"lastModified"`
}

func mountInfo(name string, info fs.FileInfo) mountFile {
	return mountFile{Path: name, IsDirectory: info.IsDir(), Size: info.Size(), LastModified: info.ModTime().UnixMilli()}
}
func (f *containerFiles) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+f.token)) != 1 {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	switch r.Method + " " + r.URL.EscapedPath() {
	case "GET /getFile", "GET /list", "GET /info", "PUT /update":
	default:
		w.WriteHeader(http.StatusForbidden)
		return
	}
	q := r.URL.Query()
	if len(q) != 1 || len(q["path"]) != 1 {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	name := strings.TrimPrefix(q.Get("path"), "/")
	if name == "" && f.cwd.root == nil && r.Method == "GET" {
		switch r.URL.Path {
		case "/info":
			_ = json.NewEncoder(w).Encode(mountFile{IsDirectory: true})
		case "/list":
			items := []mountFile{}
			for name := range f.mounts {
				items = append(items, mountFile{Path: name, IsDirectory: true})
			}
			sort.Slice(items, func(i, j int) bool { return items[i].Path < items[j].Path })
			_ = json.NewEncoder(w).Encode(items)
		default:
			w.WriteHeader(http.StatusForbidden)
		}
		return
	}
	mount, rel := f.cwd, name
	if mount.root == nil {
		alias, suffix, _ := strings.Cut(name, "/")
		mount, rel = f.mounts[alias], suffix
	}
	if mount.root == nil || (name != "" && !fs.ValidPath(name)) || strings.Contains(name, "\\") {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	if rel == "" {
		rel = "."
	}
	if r.URL.Path == "/update" {
		if !mount.writable || rel == "." {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 32<<20)
		upload, _, err := r.FormFile("file")
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		defer upload.Close()
		defer r.MultipartForm.RemoveAll()
		data, err := io.ReadAll(upload)
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		file, err := mount.root.OpenFile(rel, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0666)
		if err != nil {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		_, err = file.Write(data)
		if errors.Join(err, file.Close()) != nil {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	file, err := mount.root.Open(rel)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			w.WriteHeader(http.StatusNotFound)
		} else {
			w.WriteHeader(http.StatusForbidden)
		}
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	switch r.URL.Path {
	case "/info":
		_ = json.NewEncoder(w).Encode(mountInfo(name, info))
	case "/list":
		entries, err := file.ReadDir(-1)
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		items := []mountFile{}
		for _, entry := range entries {
			if i, err := mount.root.Stat(filepath.Join(rel, entry.Name())); err == nil {
				items = append(items, mountInfo(path.Join(name, entry.Name()), i))
			}
		}
		_ = json.NewEncoder(w).Encode(items)
	case "/getFile":
		if !info.Mode().IsRegular() {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		_, _ = io.Copy(w, file)
	}
}
