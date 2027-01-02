package boards

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"

	httpkit "kiao/worker/internal/core/http"
	"kiao/worker/internal/hybridflow-runner/playback/state"
)

// Relay requests bypass the board cache and the offline spool. A failed POST
// may have reached the other worker, so only inspection and Stop can be retried.
func (s *HybridflowStore) relay(ctx context.Context, target, action string, payload, result any) error {
	path := "/runner-relay/v1/" + url.PathEscape(target) + "/" + action
	_, token, _ := s.Endpoint(path)
	if token == "" {
		return &httpkit.HTTPError{Status: http.StatusForbidden, Msg: "Configure the Hybridflow service credential to delegate runs."}
	}
	body, err := s.requestContext(ctx, http.MethodPost, path, "", payload)
	var failure *httpkit.HTTPError
	if errors.As(err, &failure) {
		switch failure.Status {
		case http.StatusNotFound, http.StatusMethodNotAllowed:
			return &httpkit.HTTPError{Status: failure.Status, Msg: "This Hybridflow store does not support runner delegation. Update the store and workers."}
		case http.StatusUnauthorized, http.StatusForbidden:
			return &httpkit.HTTPError{Status: failure.Status, Msg: "Hybridflow refused access to runner delegation. Check the service credential."}
		}
	}
	if err != nil || result == nil {
		return err
	}
	if len(body) == 0 && action == "receive" {
		return nil
	}
	if err := json.Unmarshal(body, result); err != nil {
		return fmt.Errorf("incompatible runner delegation response: %w", err)
	}
	return nil
}

func (s *HybridflowStore) Exchange(ctx context.Context, target string, req state.RunnerRequest) (state.RunnerReply, error) {
	var response state.RunnerReply
	err := s.relay(ctx, target, "send", req, &response)
	// A 4xx refusal of the initial request is definitive. Once a request
	// may have reached the target, an unavailable receiver is inconclusive.
	var refusal *httpkit.HTTPError
	if req.Action == "start" && errors.As(err, &refusal) && refusal.Status >= 400 && refusal.Status < 500 {
		return state.RunnerReply{Error: refusal.Msg}, nil
	}
	return response, err
}

func (s *HybridflowStore) Receive(ctx context.Context, target string) (state.RunnerMessage, error) {
	var msg state.RunnerMessage
	err := s.relay(ctx, target, "receive", nil, &msg)
	return msg, err
}

func (s *HybridflowStore) Reply(ctx context.Context, target, ticket string, reply state.RunnerReply) error {
	return s.relay(ctx, target, "reply/"+url.PathEscape(ticket), reply, nil)
}
