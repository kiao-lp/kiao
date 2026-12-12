package containerexec

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/core/httpbroker"
)

type wireObject = map[string]any

const wireBearer = "private-wire-token"

type wireFixture struct {
	t               *testing.T
	service         string
	provider        *httptest.Server
	paths, policies wireObject
	grants          []httpbroker.Grant
	broker          httpbroker.Broker
	active          atomic.Bool
	audit           bytes.Buffer
}

func newWireFixture(t *testing.T, service string, h http.HandlerFunc) *wireFixture {
	t.Helper()
	f := &wireFixture{t: t, service: service, provider: httptest.NewTLSServer(h), paths: wireObject{}, policies: wireObject{}}
	t.Cleanup(f.provider.Close)
	store, err := credentials.Open(t.TempDir(), filepath.Join(t.TempDir(), "account"), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	registry, err := httpbroker.OpenRegistry(store.Location())
	if err != nil {
		t.Fatal(err)
	}
	f.broker = httpbroker.Broker{Registry: registry, Store: store, Transport: f.provider.Client().Transport,
		Log: slog.New(slog.NewJSONHandler(&f.audit, nil))}
	f.active.Store(true)
	f.credential(wireBearer)
	return f
}

func (f *wireFixture) credential(value string) {
	f.t.Helper()
	c := httpbroker.Connection{Type: f.service, BaseURL: f.provider.URL, AuthScheme: "bearer", Mode: "bearer", Secret: value}
	if err := httpbroker.ConfigureConnection(f.broker.Store, f.service, bytes.NewReader(wireJSON(f.t, c))); err != nil {
		f.t.Fatal(err)
	}
}

func wireJSON(t *testing.T, v any) []byte {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func content(media string, schema wireObject) wireObject {
	return wireObject{media: wireObject{"schema": schema}}
}

func wireParam(where, name string) wireObject {
	return wireObject{"in": where, "name": name, "required": true, "schema": wireObject{"type": "string"}}
}

func locationResponse() wireObject {
	return wireObject{"description": "Worker-only Location", "headers": wireObject{"Location": wireObject{"schema": wireObject{"type": "string"}}}}
}

// Each case declares both the provider messages and the exact grant used to call them.
func (f *wireFixture) operation(method, route, id string, resource wireObject) (wireObject, wireObject) {
	item, ok := f.paths[route].(wireObject)
	if !ok {
		item = wireObject{}
		f.paths[route] = item
	}
	op := wireObject{"operationId": id, "responses": wireObject{"200": wireObject{"description": "Result",
		"content": content("application/json", wireObject{"$ref": "#/components/schemas/Provider"})}}}
	item[strings.ToLower(method)] = op
	p := wireObject{"contract": "openapi.json", "resourceSchema": "openapi.json#/components/schemas/Resource",
		"bindings": wireObject{}, "authentication": wireObject{"scheme": "bearer", "connectionType": f.service},
		"response": wireObject{"200": wireObject{"select": wireObject{"value": "/value"}, "publicSchema": "openapi.json#/components/schemas/Public"}}}
	f.policies[id] = p
	f.grants = append(f.grants, httpbroker.Grant{OperationID: id, Connection: f.service, Resource: resource})
	return op, p
}

func (f *wireFixture) approve(custom ...wireObject) {
	t := f.t
	t.Helper()
	properties := wireObject{}
	for _, g := range f.grants {
		for k := range g.Resource {
			properties[k] = wireObject{"type": "string"}
		}
	}
	value := wireObject{"value": wireObject{"type": "string"}}
	schemas := wireObject{"Resource": wireObject{"type": "object", "additionalProperties": false, "properties": properties},
		"Provider": wireObject{"type": "object", "properties": value, "required": []string{"value"}},
		"Public":   wireObject{"type": "object", "additionalProperties": false, "properties": value, "required": []string{"value"}}}
	for _, additions := range custom {
		for name, schema := range additions {
			schemas[name] = schema
		}
	}
	spec := wireObject{"openapi": "3.1.1", "info": wireObject{"title": "Local provider", "version": "1.0.0"}, "paths": f.paths,
		"servers": []any{wireObject{"url": f.provider.URL}}, "security": []any{wireObject{"bearer": []string{}}},
		"components": wireObject{"schemas": schemas, "securitySchemes": wireObject{"bearer": wireObject{"type": "http", "scheme": "bearer"}}}}
	manifest := wireObject{"schemaVersion": 1, "integration": f.service, "contracts": []string{"openapi.json"}, "operations": f.policies}
	repo := t.TempDir()
	if err := os.Mkdir(filepath.Join(repo, "scripts"), 0700); err != nil {
		t.Fatal(err)
	}
	files := map[string][]byte{"apm.yml": []byte("name: courtier-" + f.service + "\nversion: 1.0.0\n"),
		"SKILL.md":     []byte("---\nname: courtier-" + f.service + "\ndescription: Local HTTP provider.\n---\n"),
		"scripts/call": []byte("curl --unix-socket \"$KIAO_CHANNEL_SOCKET\" --json @- http://localhost/delegate/http\n"),
		"openapi.json": wireJSON(t, spec), "kiao-broker.json": wireJSON(t, manifest)}
	for name, b := range files {
		if err := os.WriteFile(filepath.Join(repo, name), b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	git := func(args ...string) string {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = repo
		b, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("fixture git: %s: %v", b, err)
		}
		return strings.TrimSpace(string(b))
	}
	git("init", "-q", "--template=")
	git("add", "-f", ".")
	git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", "-c", "core.hooksPath=/dev/null", "commit", "-qm", "fixture")
	rec, err := f.broker.Registry.Import(repo, git("rev-parse", "HEAD"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = f.broker.Registry.Approve(rec.Revision); err != nil {
		t.Fatal(err)
	}
	for i := range f.grants {
		f.grants[i].Approval = rec.Revision
	}
}

func (f *wireFixture) channel() *http.Client {
	t := f.t
	t.Helper()
	session, err := f.broker.Open(f.grants, f.active.Load)
	if err != nil {
		t.Fatal(err)
	}
	dir, err := os.MkdirTemp("", "wire-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	stop, err := openExecutionChannel(t.Context(), dir, nil, nil, "", session)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(stop)
	tr := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", filepath.Join(dir, "channel.sock"))
	}}
	t.Cleanup(tr.CloseIdleConnections)
	return &http.Client{Transport: tr, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func (f *wireFixture) invoke(client *http.Client, operation string, resource, params wireObject, status int, wantMedia ...string) []byte {
	t := f.t
	t.Helper()
	if params == nil {
		params = wireObject{}
	}
	data := wireJSON(t, wireObject{"integration": f.service, "operation": operation, "resource": resource, "parameters": params})
	resp, err := client.Post("http://localhost"+httpbroker.Endpoint, "application/json", bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(resp.Body)
	if err != nil || resp.StatusCode != status {
		t.Fatalf("%s: status %d (want %d), %d public bytes, read error %v", operation, resp.StatusCode, status, len(b), err)
	}
	if len(wantMedia) != 0 && (resp.Header.Get("Content-Type") != wantMedia[0] ||
		resp.Header.Get("Content-Length") != strconv.Itoa(len(b)) || resp.Header.Get("X-Content-Type-Options") != "nosniff") {
		t.Fatalf("%s: incorrect public file metadata", operation)
	}
	for _, h := range []string{"Location", "Set-Cookie", "Authorization", "X-Provider"} {
		if resp.Header.Get(h) != "" {
			t.Fatalf("%s: private response header %s", operation, h)
		}
	}
	if status >= 400 && !bytes.Contains(b, []byte(fmt.Sprintf("\"status\":%d", status))) {
		t.Fatalf("%s: missing public error", operation)
	}
	return b
}
