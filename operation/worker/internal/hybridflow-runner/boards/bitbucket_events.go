package boards

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
)

// BitbucketEventTypes uses the store's default archive filter on both boards
// and cards. Only the presence of each card type is public here.
func (s *HybridflowStore) BitbucketEventTypes(ctx context.Context) ([]string, error) {
	if !s.HasBoards() {
		return nil, nil
	}
	var found []string
	var problem error
	for _, kind := range []string{FlowNodeTypeBitbucketPRStatus, FlowNodeTypeBitbucketCommitStatus} {
		data, err := s.requestContext(ctx, http.MethodGet, "/search?kind=card&type="+kind+"&limit=1", "", nil)
		if err != nil {
			problem = err
			continue
		}
		var result struct {
			Hits []struct {
				Type     string `json:"type"`
				Archived bool   `json:"archived"`
			} `json:"hits"`
		}
		if json.Unmarshal(data, &result) != nil || result.Hits == nil {
			problem = errors.New("invalid board search response")
			continue
		}
		for _, hit := range result.Hits {
			if hit.Type == kind && !hit.Archived {
				found = append(found, kind)
				break
			}
			problem = errors.New("unexpected result in filtered board search")
		}
	}
	return found, problem
}
