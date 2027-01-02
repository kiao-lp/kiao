package containerexec

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kiao/worker/internal/core/credentials"
)

type providerFunc func(*http.Request) (*http.Response, error)

func (f providerFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestResponsesExecutionGrant(t *testing.T) {
	vault, err := credentials.Open(t.TempDir(), filepath.Join(t.TempDir(), "vault"), "")
	if err != nil {
		t.Fatal(err)
	}
	save := func(key string) {
		t.Helper()
		if err := vault.Put(ResponsesCredential, credentials.Values{Secret: key}); err != nil {
			t.Fatal(err)
		}
	}
	save("first-project-key")

	received := make(chan *http.Request, 8)
	entered := make(chan struct{})
	exited := make(chan struct{})
	transport := Responses{Store: vault, client: &http.Client{Transport: providerFunc(func(req *http.Request) (*http.Response, error) {
		received <- req
		defer req.Body.Close()
		var body map[string]any
		if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
			return nil, err
		}
		if req.URL.String() != responsesOrigin+responsesPath || req.Method != "POST" || req.Header.Get("Cookie") != "" || req.Header.Get("OpenAI-Organization") != "" {
			t.Error("provider route or headers exceeded the grant")
		}
		if body["store"] != false || body["previous_response_id"] != nil || body["conversation"] != nil {
			t.Error("provider received a stored-resource reference")
		}
		if body["instructions"] == "wait" {
			close(entered)
			<-req.Context().Done()
			close(exited)
			return nil, req.Context().Err()
		}
		if body["instructions"] == "refuse" {
			return &http.Response{StatusCode: 401, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("private provider diagnostic"))}, nil
		}
		if body["instructions"] == "diagnostic" {
			return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: io.NopCloser(strings.NewReader("data: " + req.Header.Get("Authorization") + "\n\n"))}, nil
		}
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: io.NopCloser(strings.NewReader("data: public\n\n"))}, nil
	})}}
	g := Grant{Operation: responsesOperation(), Credential: ResponsesCredential}
	for _, change := range []func(*Grant){func(x *Grant) { x.Destination = "https://other.example" }, func(x *Grant) { x.Method = "GET" }, func(x *Grant) { x.Resource = "/v1/files" }, func(x *Grant) { x.Credential = credentials.Hybridflow }} {
		other := g
		change(&other)
		if transport.Check(other) == nil {
			t.Fatal("accepted another service or authority")
		}
	}
	dir := t.TempDir()
	stop, err := openExecutionChannel(t.Context(), dir, []Grant{g}, map[string]Transport{ResponsesTransport: transport}, "selected", nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(stop)
	unix := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", filepath.Join(dir, "channel.sock"))
	}}
	t.Cleanup(unix.CloseIdleConnections)
	client := &http.Client{Transport: unix, Timeout: 5 * time.Second}
	request := func(method, path, body string) (int, string, error) {
		req, err := http.NewRequest(method, "http://localhost"+path, strings.NewReader(body))
		if err != nil {
			return 0, "", err
		}
		req.Header.Set("Cookie", "caller-cookie")
		req.Header.Set("OpenAI-Organization", "caller-org")
		req.Header.Set("Authorization", "Bearer caller")
		resp, err := client.Do(req)
		if err != nil {
			return 0, "", err
		}
		defer resp.Body.Close()
		out, err := io.ReadAll(resp.Body)
		return resp.StatusCode, string(out), err
	}
	body := func(extra string) string { return `{"model":"selected","stream":true,"input":[]` + extra + `}` }
	for _, tc := range []struct {
		method, path, body string
		code               int
	}{
		{"GET", responsesPath, body(""), 403},
		{"POST", responsesPath + "?another=1", body(""), 403},
		{"POST", "/v1/files", body(""), 404},
		{"POST", "/delegate", `{"transport":"codex-responses","destination":"https://api.openai.com","resource":"/v1/responses","operation":"POST"}`, 403},
		{"POST", responsesPath, `{"model":"other","stream":true,"input":[]}`, 400},
		{"POST", responsesPath, body(`,"tools":[{"type":"namespace","tools":[{"type":"web_search"}]}]`), 400},
		{"POST", responsesPath, body(`,"tools":[{"type":"mcp","server_url":"https://other.example"}]`), 400},
		{"POST", responsesPath, `{"model":"selected","stream":true,"input":[{"type":"item_reference","id":"file-id"}]}`, 400},
		{"POST", responsesPath, `{"model":"selected","stream":true,"input":[{"content":[{"type":"input_image","image_url":"https://other.example/pic"}]}]}`, 400},
	} {
		if code, _, err := request(tc.method, tc.path, tc.body); err != nil || code != tc.code {
			t.Fatalf("%s %s: %d, %v", tc.method, tc.path, code, err)
		}
	}
	if len(received) != 0 {
		t.Fatal("refused call reached the provider")
	}
	for _, key := range []string{"first-project-key", "rotated-project-key"} {
		save(key)
		code, out, err := request("POST", responsesPath, body(`,"store":true,"previous_response_id":"another","conversation":"old"`))
		if code != 200 || err != nil || out != "data: public\n\n" {
			t.Fatalf("provider result %d, %q, %v", code, out, err)
		}
		if (<-received).Header.Get("Authorization") != "Bearer "+key {
			t.Fatal("wrong upstream identity")
		}
	}
	code, out, err := request("POST", responsesPath, body(`,"instructions":"diagnostic"`))
	if code != 200 || err != nil || out != "data: Bearer [redacted]\n\n" {
		t.Fatal("upstream bearer disclosure in event stream")
	}
	<-received
	code, out, err = request("POST", responsesPath, body(`,"instructions":"refuse"`))
	if code != 502 || err != nil || strings.Contains(out, "private provider") {
		t.Fatalf("provider error disclosure: %d, %q, %v", code, out, err)
	}
	<-received
	save("")
	if code, _, _ := request("POST", responsesPath, body("")); code != 502 || len(received) != 0 {
		t.Fatal("cleared credential was used")
	}
	save("restored")
	requestDone := make(chan struct{})
	go func() { defer close(requestDone); request("POST", responsesPath, body(`,"instructions":"wait"`)) }()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("provider did not start")
	}
	stop()
	select {
	case <-exited:
	case <-time.After(5 * time.Second):
		t.Fatal("provider request survived the execution")
	}
	<-requestDone
	if _, _, err := request("POST", responsesPath, body("")); err == nil {
		t.Fatal("expired socket accepted another request")
	}
}
