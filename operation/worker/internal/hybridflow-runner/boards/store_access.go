package boards

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
)

// CheckAccess reads one change through the authenticated worker API. The worker
// resolves the same store and service credential as it does for the board tools.
// The response and transport errors are untrusted and can contain credentials.
func (s *HybridflowStore) CheckAccess(ctx context.Context, workerURL, token string) (transient bool, err error) {
	base, _, _ := s.Endpoint("/changes")
	if base == "" {
		return false, errors.New("Configure Hybridflow Credentials on this worker.")
	}
	store, err := url.Parse(base)
	if err != nil || (store.Scheme != "http" && store.Scheme != "https") || store.Hostname() == "" ||
		store.User != nil || store.RawQuery != "" || store.Fragment != "" {
		return false, errors.New("The Hybridflow store URL is invalid. Check Hybridflow Credentials on this worker.")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, workerURL+"/hybridflow-runner/changes?limit=1", nil)
	if err != nil {
		return false, errors.New("The worker URL for the Hybridflow access check is invalid.")
	}
	req.Header.Set("Authorization", "Bearer "+token)
	client := *s.Client
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	if err != nil {
		return storeAccessReadError(err)
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK:
		var page struct {
			Changes []json.RawMessage
			Cursor  *int64
		}
		if err := json.NewDecoder(io.LimitReader(resp.Body, 8192)).Decode(&page); err != nil {
			return storeAccessReadError(err)
		}
		if page.Changes == nil || len(page.Changes) > 1 || page.Cursor == nil {
			return false, errors.New("The worker returned an invalid Hybridflow changes page. Check the configured store URL.")
		}
		return false, nil
	case http.StatusUnauthorized, http.StatusForbidden:
		return false, fmt.Errorf("Access was refused (HTTP %d). Check authentication on the worker and its Hybridflow Credentials.", resp.StatusCode)
	case http.StatusRequestTimeout, http.StatusTooManyRequests, http.StatusInternalServerError,
		http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
		return true, fmt.Errorf("The worker's Hybridflow read returned HTTP %d.", resp.StatusCode)
	default:
		return false, fmt.Errorf("The worker's Hybridflow read returned HTTP %d. Check the configured store URL.", resp.StatusCode)
	}
}

func storeAccessReadError(err error) (bool, error) {
	var network net.Error
	switch {
	case errors.Is(err, context.DeadlineExceeded), errors.As(err, &network) && network.Timeout():
		return true, errors.New("The worker's Hybridflow read timed out.")
	case errors.Is(err, context.Canceled):
		return false, errors.New("The Hybridflow access check was cancelled.")
	case network != nil, errors.Is(err, io.ErrUnexpectedEOF):
		return true, errors.New("The worker's Hybridflow read was interrupted.")
	default:
		return false, errors.New("The worker returned an invalid Hybridflow changes page. Check the configured store URL.")
	}
}
