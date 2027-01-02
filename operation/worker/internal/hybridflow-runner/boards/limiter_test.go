package boards

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPassLimiterDistinguishesEndOfBranchFromMissingSuccessor(t *testing.T) {
	for _, test := range []struct {
		name     string
		response string
		wantErr  bool
	}{
		{"end of branch", `{"flowNode":{"id":"limit","type":"limiter","status":"done"},"successor":""}`, false},
		{"missing field", `{"flowNode":{"id":"limit","type":"limiter","status":"done"}}`, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				_, _ = io.WriteString(w, test.response)
			}))
			t.Cleanup(server.Close)
			store := NewHybridflowStore(server.URL, "")
			node, next, err := store.PassLimiter(t.Context(), "board", "limit", "run", 1, nil)
			if test.wantErr {
				if err == nil {
					t.Fatal("accepted a limiter pass missing the successor field")
				}
				return
			}
			if err != nil || node == nil || node.Status != FlowNodeStatusDone || next != "" {
				t.Fatalf("pass = (%+v, %q, %v), want a completed limiter ending the branch", node, next, err)
			}
		})
	}
}
