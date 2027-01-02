package playback

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"kiao/worker/internal/core/access"
	httpkit "kiao/worker/internal/core/http"
	idgen "kiao/worker/internal/core/ids"
	"kiao/worker/internal/hybridflow-runner/boards"
)

const (
	maxCardTestRepetitions = 10
	maxCardTestAttempts    = 40
	maxCardTestVariants    = 8
	cardTestHistoryPage    = 20
)

var cardTestDefaultVariant = CardTestVariant{ID: "card", Label: "Card configuration"}

type CardTestCampaignRequest struct {
	Revision    int64                    `json:"revision,omitempty"`
	TestIDs     []string                 `json:"testIds"`
	Repetitions int                      `json:"repetitions"`
	Variants    []CardTestVariantRequest `json:"variants,omitempty"`
	Evaluator   *CardTestEvaluator       `json:"evaluator,omitempty"`
}

type CardTestVariantRequest struct {
	Model       string `json:"model,omitempty"`
	AgentCommit string `json:"agentCommit,omitempty"`
}

type CardTestVariant struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	CardTestVariantRequest
}

type CardTestCase struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type CardTestCampaignPlan struct {
	CardRevision int64              `json:"cardRevision"`
	Repetitions  int                `json:"repetitions"`
	Tests        []CardTestCase     `json:"tests"`
	Variants     []CardTestVariant  `json:"variants"`
	Evaluator    *CardTestEvaluator `json:"evaluator,omitempty"`
}

func (p CardTestCampaignPlan) total() int { return len(p.Tests) * len(p.Variants) * p.Repetitions }

type CardTestCampaign struct {
	CardTestCampaignPlan
	ID          string    `json:"id"`
	StartedAt   time.Time `json:"startedAt"`
	QuickTestID string    `json:"quickTestId,omitempty"`
	State       string    `json:"state"`
	Completed   int       `json:"completed"`
	Total       int       `json:"total"`
}

type CardTestHistory struct {
	Campaigns  []CardTestCampaign `json:"campaigns"`
	NextBefore int64              `json:"nextBefore,omitempty"`
}

type CardTestCampaignDetail struct {
	CardTestCampaign
	Attempts []CardTestAttemptSummary `json:"attempts"`
}

type CardTestAttemptSummary struct {
	ID                  string     `json:"id"`
	TestID              string     `json:"testId"`
	VariantID           string     `json:"variantId"`
	Repetition          int        `json:"repetition"`
	State               string     `json:"state"`
	StartedAt           time.Time  `json:"startedAt"`
	ExpiresAt           *time.Time `json:"expiresAt,omitempty"`
	DurationMS          *int64     `json:"durationMs,omitempty"`
	CostUSD             *float64   `json:"costUSD,omitempty"`
	ManualVerdict       string     `json:"manualVerdict,omitempty"`
	EvaluationState     string     `json:"evaluationState,omitempty"`
	CaseFingerprint     string     `json:"caseFingerprint,omitempty"`
	ResponseFingerprint string     `json:"responseFingerprint,omitempty"`
}

func cardTestCampaignFromRecord(record boards.CardTestCampaignRecord, now time.Time) (CardTestCampaign, error) {
	campaign := CardTestCampaign{ID: record.ID, StartedAt: record.StartedAt, QuickTestID: record.QuickTestID, Completed: record.Completed}
	if err := json.Unmarshal(record.Plan, &campaign.CardTestCampaignPlan); err != nil {
		return campaign, err
	}
	campaign.Total = campaign.total()
	switch {
	case record.ExpiresAt != nil && now.Before(*record.ExpiresAt):
		campaign.State = "running"
	case record.ExpiresAt == nil && campaign.Completed == campaign.Total:
		campaign.State = "complete"
	default:
		campaign.State = "interrupted"
	}
	return campaign, nil
}

func (r *ChainRunner) CardTestHistory(ctx context.Context, actor, handle, id string, before int64) (CardTestHistory, error) {
	if _, _, err := r.cardTestNode(handle, id); err != nil {
		return CardTestHistory{}, err
	}
	records, err := r.CardTests.ListCardTestCampaigns(ctx, id, actor, before)
	if err != nil {
		return CardTestHistory{}, err
	}
	history := CardTestHistory{Campaigns: make([]CardTestCampaign, 0, len(records))}
	if len(records) > cardTestHistoryPage {
		records = records[:cardTestHistoryPage]
		history.NextBefore = records[len(records)-1].Cursor
	}
	now := time.Now()
	for _, record := range records {
		campaign, err := cardTestCampaignFromRecord(record, now)
		if err != nil {
			return CardTestHistory{}, err
		}
		history.Campaigns = append(history.Campaigns, campaign)
	}
	return history, nil
}

func (r *ChainRunner) CardTestCampaign(ctx context.Context, actor, handle, id, campaign string) (CardTestCampaignDetail, error) {
	if _, _, err := r.cardTestNode(handle, id); err != nil {
		return CardTestCampaignDetail{}, err
	}
	return r.readCardTestCampaign(ctx, actor, id, campaign)
}

func (r *ChainRunner) readCardTestCampaign(ctx context.Context, actor, node, campaign string) (CardTestCampaignDetail, error) {
	record, err := r.CardTests.ReadCardTestCampaign(ctx, node, campaign, actor)
	if err != nil {
		return CardTestCampaignDetail{}, err
	}
	now := time.Now()
	header, err := cardTestCampaignFromRecord(record, now)
	if err != nil {
		return CardTestCampaignDetail{}, err
	}
	detail := CardTestCampaignDetail{CardTestCampaign: header, Attempts: make([]CardTestAttemptSummary, 0, len(record.Attempts))}
	for _, raw := range record.Attempts {
		var attempt CardTestAttemptSummary
		if err := json.Unmarshal(raw, &attempt); err != nil {
			return CardTestCampaignDetail{}, err
		}
		if attempt.State == "running" && (header.State == "interrupted" || attempt.ExpiresAt != nil && !now.Before(*attempt.ExpiresAt)) {
			attempt.State = "error"
		}
		if attempt.EvaluationState == "running" && header.State != "running" {
			attempt.EvaluationState = "error"
		}
		detail.Attempts = append(detail.Attempts, attempt)
	}
	return detail, nil
}

func (r *ChainRunner) StartCardTestCampaign(ctx, worker context.Context, owner access.Identity, handle, id string, req CardTestCampaignRequest) (CardTestCampaign, error) {
	board, node, err := r.cardTestNode(handle, id)
	if err != nil {
		return CardTestCampaign{}, err
	}
	if req.Revision != 0 && req.Revision != node.Revision {
		return CardTestCampaign{}, &httpkit.HTTPError{Status: http.StatusConflict, Msg: "The card changed. Reload it before running the tests."}
	}
	if reason := r.RunnerRefusal(node); reason != "" {
		return CardTestCampaign{}, &httpkit.HTTPError{Status: http.StatusConflict, Msg: reason}
	}
	plan, definitions, err := planCardTests(node, req)
	if err != nil {
		return CardTestCampaign{}, err
	}
	evaluator := r.prepareCardTestEvaluator(req.Evaluator)
	groups := make([]preparedCardTest, 0, len(definitions)*len(plan.Variants))
	var baseline PlayAgent
	var baselineErr error
	if node.IsAI() {
		fresh := node
		fresh.Chat = ""
		baseline, baselineErr = r.ResolveAgent(fresh)
	}
	for i, variant := range plan.Variants {
		var agent *PlayAgent
		var agentErr error
		if node.IsAI() {
			agent, agentErr = r.cardTestVariantAgent(ctx, node, baseline, baselineErr, variant.CardTestVariantRequest)
			if agent != nil && i > 0 && agent.Snapshot != nil && variant.AgentCommit != "" {
				version := string(agent.Snapshot.Version)
				if version != "" {
					plan.Variants[i].Label = testVariantLabel(variant.Model, "v"+version)
				}
			}
		}
		for _, def := range definitions {
			prepared := r.prepareCardTestWithAgent(board, cardWithTestProfile(node, def), def, agent, agentErr)
			prepared.attempt.VariantID = variant.ID
			groups = append(groups, prepared)
		}
	}
	campaign := CardTestCampaign{
		CardTestCampaignPlan: plan, ID: idgen.RandID(), StartedAt: time.Now().UTC(), State: "running", Total: plan.total(),
	}
	expires := campaign.StartedAt.Add(time.Minute)
	err = r.CardTests.StartCardTestCampaign(ctx, node.ID, owner.User, boards.CardTestCampaignStart{
		ID: campaign.ID, Revision: node.Revision, TestIDs: req.TestIDs, StartedAt: campaign.StartedAt, ExpiresAt: expires, Plan: &plan,
	})
	if err != nil {
		return CardTestCampaign{}, err
	}
	go r.executeCardTestCampaign(worker, owner, node.ID, campaign, groups, evaluator)
	return campaign, nil
}

func planCardTests(node boards.FlowNode, req CardTestCampaignRequest) (CardTestCampaignPlan, []boards.CardTestDefinition, error) {
	bad := func(message string) (CardTestCampaignPlan, []boards.CardTestDefinition, error) {
		return CardTestCampaignPlan{}, nil, &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: message}
	}
	if len(req.TestIDs) == 0 || req.Repetitions < 1 || req.Repetitions > maxCardTestRepetitions ||
		len(req.Variants) >= maxCardTestVariants || len(req.TestIDs)*req.Repetitions*(1+len(req.Variants)) > maxCardTestAttempts {
		return bad(fmt.Sprintf("Select tests, 1 to %d repetitions, and up to %d configurations for a total of at most %d attempts.",
			maxCardTestRepetitions, maxCardTestVariants, maxCardTestAttempts))
	}
	if !node.IsAI() && len(req.Variants) > 0 {
		return bad("Only AI cards can compare models or agent publications.")
	}
	if req.Evaluator != nil && (strings.TrimSpace(req.Evaluator.AgentID) == "" ||
		(node.IsAI() && strings.TrimSpace(node.Settings.Agent) == req.Evaluator.AgentID)) {
		return bad("Choose a separate published agent to evaluate the test output.")
	}
	plan := CardTestCampaignPlan{CardRevision: node.Revision, Repetitions: req.Repetitions,
		Variants: []CardTestVariant{cardTestDefaultVariant}, Evaluator: req.Evaluator}
	known := make(map[string]boards.CardTestDefinition, len(node.Tests))
	for _, def := range node.Tests {
		known[def.ID] = def
	}
	definitions := make([]boards.CardTestDefinition, 0, len(req.TestIDs))
	for _, id := range req.TestIDs {
		def, exists := known[id]
		if !exists {
			return bad("Select distinct saved tests on this card.")
		}
		plan.Tests = append(plan.Tests, CardTestCase{ID: id, Name: def.Name})
		definitions = append(definitions, def)
		delete(known, id)
	}
	seen := map[CardTestVariantRequest]bool{{}: true}
	for i, variant := range req.Variants {
		variant.Model = strings.TrimSpace(variant.Model)
		variant.AgentCommit = strings.ToLower(strings.TrimSpace(variant.AgentCommit))
		if seen[variant] {
			return bad("Choose distinct model or publication overrides.")
		}
		seen[variant] = true
		fingerprint := variant.AgentCommit
		if len(fingerprint) > 12 {
			fingerprint = fingerprint[:12]
		}
		plan.Variants = append(plan.Variants, CardTestVariant{ID: strconv.Itoa(i + 1),
			Label: testVariantLabel(variant.Model, fingerprint), CardTestVariantRequest: variant})
	}
	return plan, definitions, nil
}

func testVariantLabel(model, version string) string {
	if version == "" {
		return model
	}
	if model == "" {
		return version
	}
	return version + " · " + model
}

func (r *ChainRunner) executeCardTestCampaign(ctx context.Context, owner access.Identity, node string,
	campaign CardTestCampaign, groups []preparedCardTest, evaluator preparedCardTestEvaluator) {
	defer saveCardTestEvidence(func(ctx context.Context) error {
		return r.CardTests.FinishCardTestCampaign(ctx, node, campaign.ID, owner.User)
	}, "campaign", campaign.ID)
	for repetition := 1; repetition <= campaign.Repetitions; repetition++ {
		for _, prepared := range groups {
			if ctx.Err() != nil {
				return
			}
			prepared.start(idgen.RandID(), campaign.ID, prepared.attempt.VariantID, repetition, evaluator.timeout(prepared.attempt.Definition))
			if !saveCardTestEvidence(func(ctx context.Context) error {
				return r.CardTests.StartCampaignAttempt(ctx, node, campaign.ID, owner.User, prepared.reservation())
			}, "reservation", prepared.attempt.ID) {
				return
			}
			r.runPreparedCardTest(ctx, owner, &prepared)
			prompt := evaluator.startEvaluation(&prepared.attempt)
			if !r.saveCardTestAttempt(owner.User, prepared.attempt, node) {
				return
			}
			if prompt != "" {
				r.evaluateCardTestWithAgent(ctx, owner, evaluator, &prepared.attempt, prompt)
				if !saveCardTestEvidence(func(ctx context.Context) error {
					return r.CardTests.FinishCardTestEvaluation(ctx, node, prepared.attempt.ID, owner.User, prepared.attempt.Evaluation)
				}, "evaluation", prepared.attempt.ID) {
					return
				}
			}
		}
	}
}
