package httpapi

import (
	"encoding/json"
	"net/http"
	"time"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/lib/httpx"
)

// Workers using the single-run protocol share the same reservations and history as campaigns.
func (a *API) writeSingleCardTestAttempt(w http.ResponseWriter, r *http.Request) {
	ctx, node, test := r.Context(), r.PathValue("id"), r.PathValue("test")
	request, err := decode[struct {
		ID       string          `json:"id"`
		Revision int64           `json:"revision"`
		Expires  time.Time       `json:"expires"`
		Evidence json.RawMessage `json:"evidence"`
	}](r)
	if err != nil || request.ID == "" || len(request.Evidence) == 0 {
		httpx.WriteError(w, r, entities.Invalidf("expected an attempt ID and evidence"))
		return
	}

	switch r.Method {
	case http.MethodPost:
		var initial struct {
			StartedAt  time.Time `json:"startedAt"`
			Definition struct {
				Name string `json:"name"`
			} `json:"definition"`
		}
		if err := json.Unmarshal(request.Evidence, &initial); err != nil || initial.StartedAt.IsZero() || !request.Expires.After(initial.StartedAt) {
			httpx.WriteError(w, r, entities.Invalidf("expected an attempt start and deadline"))
			return
		}
		plan, err := json.Marshal(map[string]any{
			"cardRevision": request.Revision, "repetitions": 1,
			"tests":    []map[string]string{{"id": test, "name": initial.Definition.Name}},
			"variants": []map[string]string{{"id": "card", "label": "Card configuration"}},
		})
		if err == nil {
			err = a.cardTests.StartCardTestCampaign(ctx, node, entities.CardTestCampaignStart{
				ID: request.ID, Revision: request.Revision, TestIDs: []string{test},
				StartedAt: initial.StartedAt, ExpiresAt: request.Expires, Plan: plan,
				First: &entities.CardTestAttemptStart{ID: request.ID, TestID: test, ExpiresAt: request.Expires, Evidence: request.Evidence},
			})
		}
		writeTestEvidence(w, r, nil, err)
	case http.MethodPut:
		writeTestEvidence(w, r, nil, a.cardTests.FinishCardTestAttempt(ctx, node, request.ID, request.Evidence))
	case http.MethodPatch:
		value, err := a.cardTests.ReviewCardTestAttempt(ctx, node, test, request.ID, request.Evidence)
		writeTestEvidence(w, r, value, err)
	}
}
