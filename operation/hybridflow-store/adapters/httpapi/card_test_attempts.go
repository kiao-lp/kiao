package httpapi

import (
	"encoding/json"
	"net/http"
	"strconv"

	"kiao/hybridflow-store/adapters/auth"
	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/lib/httpx"
)

func (a *API) cardTestRoutes(mux *http.ServeMux) {
	if a.cardTests == nil {
		return
	}
	root := "/internal/card-test-campaigns/{id}"
	routes := map[string]http.HandlerFunc{
		"GET " + root:                                     a.listCardTestCampaigns,
		"POST " + root:                                    a.startCardTestCampaign,
		"GET " + root + "/campaigns/{campaign}":           a.readCardTestCampaign,
		"PUT " + root + "/campaigns/{campaign}":           a.finishCardTestCampaign,
		"POST " + root + "/campaigns/{campaign}/attempts": a.startCampaignAttempt,
		"GET " + root + "/latest/{test}":                  a.latestCardTestAttempt,
		"GET " + root + "/attempts/{attempt}":             a.readCardTestAttempt,
		"PUT " + root + "/attempts/{attempt}":             a.finishCardTestAttempt,
		"PUT " + root + "/attempts/{attempt}/evaluation":  a.finishCardTestEvaluation,
		"PATCH " + root + "/attempts/{attempt}":           a.reviewCardTestAttempt,
	}
	const singleRun = "/internal/card-test-attempts/{id}/{test}"
	routes["GET "+singleRun] = a.latestCardTestAttempt
	for _, method := range []string{"POST", "PUT", "PATCH"} {
		routes[method+" "+singleRun] = a.writeSingleCardTestAttempt
	}
	for pattern, handler := range routes {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			if !auth.From(r.Context()).Service() {
				httpx.WriteError(w, r, httpx.Errorf(http.StatusForbidden, "Only the worker manages test evidence."))
				return
			}
			handler(w, r)
		})
	}
}

func (a *API) listCardTestCampaigns(w http.ResponseWriter, r *http.Request) {
	var before int64
	if raw := r.URL.Query().Get("before"); raw != "" {
		var err error
		before, err = strconv.ParseInt(raw, 10, 64)
		if err != nil || before < 0 {
			httpx.WriteError(w, r, entities.Invalidf("invalid campaign cursor"))
			return
		}
	}
	value, err := a.cardTests.ListCardTestCampaigns(r.Context(), r.PathValue("id"), before)
	writeTestEvidence(w, r, value, err)
}

func (a *API) startCardTestCampaign(w http.ResponseWriter, r *http.Request) {
	start, err := decode[entities.CardTestCampaignStart](r)
	if err == nil && (start.ID == "" || len(start.TestIDs) == 0 || len(start.Plan) == 0 ||
		start.StartedAt.IsZero() || !start.ExpiresAt.After(start.StartedAt) ||
		(start.First != nil && (!validAttemptStart(*start.First) || len(start.TestIDs) != 1 || start.First.TestID != start.TestIDs[0]))) {
		err = entities.Invalidf("invalid campaign reservation")
	}
	if err == nil {
		err = a.cardTests.StartCardTestCampaign(r.Context(), r.PathValue("id"), start)
	}
	writeTestEvidence(w, r, nil, err)
}

func (a *API) readCardTestCampaign(w http.ResponseWriter, r *http.Request) {
	value, err := a.cardTests.ReadCardTestCampaign(r.Context(), r.PathValue("id"), r.PathValue("campaign"))
	writeTestEvidence(w, r, value, err)
}

func (a *API) finishCardTestCampaign(w http.ResponseWriter, r *http.Request) {
	err := a.cardTests.FinishCardTestCampaign(r.Context(), r.PathValue("id"), r.PathValue("campaign"))
	writeTestEvidence(w, r, nil, err)
}

func (a *API) startCampaignAttempt(w http.ResponseWriter, r *http.Request) {
	attempt, err := decode[entities.CardTestAttemptStart](r)
	if err == nil && !validAttemptStart(attempt) {
		err = entities.Invalidf("invalid attempt reservation")
	}
	if err == nil {
		err = a.cardTests.StartCampaignAttempt(r.Context(), r.PathValue("id"), r.PathValue("campaign"), attempt)
	}
	writeTestEvidence(w, r, nil, err)
}

func validAttemptStart(attempt entities.CardTestAttemptStart) bool {
	return attempt.ID != "" && attempt.TestID != "" && !attempt.ExpiresAt.IsZero() && len(attempt.Evidence) > 0
}

func (a *API) latestCardTestAttempt(w http.ResponseWriter, r *http.Request) {
	value, err := a.cardTests.ReadLatestCardTestAttempt(r.Context(), r.PathValue("id"), r.PathValue("test"))
	writeTestEvidence(w, r, value, err)
}

func (a *API) readCardTestAttempt(w http.ResponseWriter, r *http.Request) {
	value, err := a.cardTests.ReadCardTestAttempt(r.Context(), r.PathValue("id"), r.PathValue("attempt"))
	writeTestEvidence(w, r, value, err)
}

func (a *API) finishCardTestAttempt(w http.ResponseWriter, r *http.Request) {
	value, err := decode[json.RawMessage](r)
	if err == nil {
		err = a.cardTests.FinishCardTestAttempt(r.Context(), r.PathValue("id"), r.PathValue("attempt"), value)
	}
	writeTestEvidence(w, r, nil, err)
}

func (a *API) finishCardTestEvaluation(w http.ResponseWriter, r *http.Request) {
	value, err := decode[json.RawMessage](r)
	if err == nil {
		err = a.cardTests.FinishCardTestEvaluation(r.Context(), r.PathValue("id"), r.PathValue("attempt"), value)
	}
	writeTestEvidence(w, r, nil, err)
}

func (a *API) reviewCardTestAttempt(w http.ResponseWriter, r *http.Request) {
	payload, err := decode[struct {
		TestID string          `json:"testId"`
		Review json.RawMessage `json:"review"`
	}](r)
	var value json.RawMessage
	if err == nil {
		value, err = a.cardTests.ReviewCardTestAttempt(r.Context(), r.PathValue("id"), payload.TestID, r.PathValue("attempt"), payload.Review)
	}
	writeTestEvidence(w, r, value, err)
}

func writeTestEvidence(w http.ResponseWriter, r *http.Request, value any, err error) {
	if err != nil {
		httpx.WriteError(w, r, err)
	} else if value == nil {
		w.WriteHeader(http.StatusNoContent)
	} else {
		httpx.WriteJSON(w, http.StatusOK, value)
	}
}
