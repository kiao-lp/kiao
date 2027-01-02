package boards

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"kiao/worker/internal/core/http"
)

type KiaoReadyEvent struct {
	Board string `json:"board"`
	ID    string `json:"id"`
}

func (b *BoardContent) KiaoReadyOn(node *FlowNode, runnerID string) bool {
	return (b.Board == nil || !b.Board.Archived) && node != nil &&
		node.Type == FlowNodeTypeKiaoReady && node.Enabled && !node.Archived && node.Settings.MatchesRunner(runnerID)
}

// KiaoReadyEvents waits for a configured store to come online. Retry only discovery,
// before any chain has started, even when a later page fails.
func (s *HybridflowStore) KiaoReadyEvents(ctx context.Context) ([]KiaoReadyEvent, error) {
	for delay := time.Second; ctx.Err() == nil; delay = min(2*delay, time.Minute) {
		events, err := s.listKiaoReadyEvents(ctx)
		var failure *httpkit.HTTPError
		if !errors.As(err, &failure) || failure.Status < http.StatusInternalServerError || !s.HasBoards() {
			return events, err
		}
		LogChainRun.Warn("waiting for hybridflow-store to discover Kiao Ready events", "error", err)
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(delay):
		}
	}
	return nil, ctx.Err()
}

func (s *HybridflowStore) listKiaoReadyEvents(ctx context.Context) ([]KiaoReadyEvent, error) {
	var events []KiaoReadyEvent
	seen := make(map[string]bool)
	for offset := 0; ; {
		path := fmt.Sprintf("/search?kind=card&type=%s&limit=100&offset=%d", FlowNodeTypeKiaoReady, offset)
		body, err := s.requestContext(ctx, http.MethodGet, path, "", nil)
		if err != nil {
			return nil, err
		}
		var page struct {
			Hits []struct {
				KiaoReadyEvent
				Enabled bool `json:"enabled"`
			} `json:"hits"`
			NextOffset int `json:"nextOffset"`
		}
		if err := json.Unmarshal(body, &page); err != nil {
			return nil, err
		}
		for _, hit := range page.Hits {
			if hit.Enabled && !seen[hit.ID] {
				seen[hit.ID] = true
				events = append(events, hit.KiaoReadyEvent)
			}
		}
		if page.NextOffset <= offset {
			return events, nil
		}
		offset = page.NextOffset
	}
}
