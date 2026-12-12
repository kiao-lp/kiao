package httpbroker

import (
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

func TestPinnedArtifact(t *testing.T) {
	const content = "binary\x00artifact\xff"
	const media = "application/octet-stream"
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte(content)))
	var mode atomic.Int32
	started, resume := make(chan struct{}), make(chan struct{})
	f := newTrial(t, "jira", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Accept") != media {
			t.Error("missing approved media type")
		}
		w.Header().Set("Content-Type", media)
		switch mode.Load() {
		case 1:
			w.Header().Set("Content-Type", "text/html")
		case 2:
			io.WriteString(w, "wrong bytes")
			return
		case 3:
			w.(http.Flusher).Flush()
			io.WriteString(w, strings.Repeat("a", 65))
			return
		case 4:
			http.Redirect(w, r, "/second", http.StatusFound)
			return
		case 5:
			w.Header().Set("Content-Range", "bytes 0-2/3")
		case 6:
			w.(http.Flusher).Flush()
			close(started)
			select {
			case <-resume:
			case <-r.Context().Done():
			}
		}
		io.WriteString(w, content)
	}, func(repo string, _ *Connection) {
		file := filepath.Join(repo, manifestFile)
		doc := jsonDoc(t, file)
		op := objectAt(doc, "/operations/jira.issue.get")
		delete(op, "response")
		op["artifact"] = map[string]any{
			"mediaType": media, "maxBytes": 64, "sha256FromResource": "/sha256",
		}
		// The resource has an exact grant for the digest although it is not sent upstream.
		saveDoc(t, file, doc)
		file = filepath.Join(repo, "openapi.json")
		doc = jsonDoc(t, file)
		ref := strings.TrimPrefix(op["resourceSchema"].(string), "openapi.json#")
		res := objectAt(doc, ref)
		res["properties"].(map[string]any)["sha256"] = map[string]any{"type": "string"}
		route := "/paths/~1rest~1api~13~1issue~1{issueKey}/get/responses/200"
		objectAt(doc, route)["content"] = map[string]any{
			media: map[string]any{"schema": map[string]any{"type": "string", "format": "binary"}},
		}
		saveDoc(t, file, doc)
	}, func(grant *Grant) {
		grant.Resource["sha256"] = digest
	})
	valid := strings.Replace(jiraEnvelope, `"key":"ABC-1"`, `"key":"ABC-1","sha256":"`+digest+`"`, 1)
	status, got, headers := invoke(f.session, valid, nil)
	if status != 200 || got != content || headers.Get("Content-Type") != media ||
		headers.Get("Set-Cookie") != "" || headers.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("unexpected artifact: %d %q %v", status, got, headers)
	}
	for i := int32(1); i <= 5; i++ {
		mode.Store(i)
		expectCall(t, f.session, valid, 502, `{"code":"upstream_failed","status":502}`)
	}
	mode.Store(6)
	go func() {
		<-started
		f.active.Store(false)
		close(resume)
	}()
	expectCall(t, f.session, valid, 403, `{"code":"access_denied","status":403}`)
	f.active.Store(true)
	before := f.calls.Load()
	expectCall(t, f.session, strings.Replace(valid, digest, strings.Repeat("0", 64), 1), 403, "")
	f.session.artifactBudget = 63
	expectCall(t, f.session, valid, 429, "")
	if f.calls.Load() != before {
		t.Fatal("denied artifact caused a dispatch")
	}
	files, err := os.ReadDir(f.Registry.dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range files {
		if strings.HasPrefix(file.Name(), ".artifact-") {
			t.Fatal("artifact spool leaked")
		}
	}
}
