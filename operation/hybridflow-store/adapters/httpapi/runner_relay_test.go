package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"kiao/hybridflow-store/adapters/auth"
)

func TestRunnerRelayRequiresServiceIdentityAndConsumesOnce(t *testing.T) {
	handler := New(Options{}).Handler(auth.New(auth.Options{Mode: "debug", ServiceToken: "test-worker"}), nil)
	post := func(ctx context.Context, path, body, token string) *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(ctx, http.MethodPost, "/runner-relay/v1/"+path, strings.NewReader(body))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		return w
	}
	ctx := t.Context()
	for _, path := range []string{"B/send", "B/receive", "B/reply/unknown"} {
		if got := post(ctx, path, "{}", "").Code; got != http.StatusForbidden {
			t.Fatalf("%s without service credential returned %d", path, got)
		}
	}
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() { done <- post(ctx, "B/send", `{"id":"one"}`, "test-worker") }()
	delivery := post(ctx, "B/receive", "", "test-worker")
	var message struct {
		Ticket string
		Body   struct{ ID string }
	}
	if delivery.Code != 200 || json.Unmarshal(delivery.Body.Bytes(), &message) != nil || message.Ticket == "" || message.Body.ID != "one" {
		t.Fatalf("message: %d %s", delivery.Code, delivery.Body.String())
	}
	// A second receiver cannot pick up the message even before the reply.
	short, cancel := context.WithTimeout(ctx, 20*time.Millisecond)
	defer cancel()
	if duplicate := post(short, "B/receive", "", "test-worker"); duplicate.Body.Len() != 0 {
		t.Fatalf("redelivered: %s", duplicate.Body.String())
	}
	if got := post(ctx, "A/reply/"+message.Ticket, "{}", "test-worker").Code; got != 404 {
		t.Fatalf("wrong target returned %d", got)
	}
	if got := post(ctx, "B/reply/"+message.Ticket, `{"ok":true}`, "test-worker").Code; got != 204 {
		t.Fatalf("reply returned %d", got)
	}
	response := <-done
	if response.Code != 200 || strings.TrimSpace(response.Body.String()) != `{"ok":true}` {
		t.Fatalf("response: %d %s", response.Code, response.Body.String())
	}
	if got := post(ctx, "B/reply/"+message.Ticket, "{}", "test-worker").Code; got != 404 {
		t.Fatalf("duplicate reply returned %d", got)
	}
}
