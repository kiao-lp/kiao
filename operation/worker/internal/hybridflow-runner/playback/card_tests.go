package playback

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"kiao/worker/internal/core/access"
	httpkit "kiao/worker/internal/core/http"
	idgen "kiao/worker/internal/core/ids"
	"kiao/worker/internal/hybridflow-runner/boards"
)

type CardTestAttempts interface {
	StartCardTestCampaign(ctx context.Context, node, actor string, start boards.CardTestCampaignStart) error
	ListCardTestCampaigns(ctx context.Context, node, actor string, before int64) ([]boards.CardTestCampaignRecord, error)
	ReadCardTestCampaign(ctx context.Context, node, campaign, actor string) (boards.CardTestCampaignRecord, error)
	FinishCardTestCampaign(ctx context.Context, node, campaign, actor string) error
	StartCampaignAttempt(ctx context.Context, node, campaign, actor string, start boards.CardTestAttemptStart) error
	ReadLatestCardTestAttempt(ctx context.Context, node, test, actor string) (json.RawMessage, error)
	ReadCardTestAttempt(ctx context.Context, node, attempt, actor string) (json.RawMessage, error)
	FinishCardTestAttempt(ctx context.Context, node, attempt, actor string, evidence any) error
	FinishCardTestEvaluation(ctx context.Context, node, attempt, actor string, evaluation any) error
	ReviewCardTestAttempt(ctx context.Context, node, test, attempt, actor string, review any) (json.RawMessage, error)
}

type CardTestConfiguration struct {
	RunnerID          string          `json:"runnerId,omitempty"`
	ContainerProfile  string          `json:"containerProfile"`
	ContainerRevision string          `json:"containerRevision,omitempty"`
	Folder            string          `json:"folder"`
	TimeoutSeconds    int             `json:"timeoutSeconds,omitempty"`
	Environment       []string        `json:"environment,omitempty"`
	ScriptType        string          `json:"scriptType,omitempty"`
	AgentName         string          `json:"agentName,omitempty"`
	AgentID           string          `json:"agentId,omitempty"`
	AgentVersion      string          `json:"agentVersion,omitempty"`
	AgentCommit       string          `json:"agentCommit,omitempty"`
	Harness           string          `json:"harness,omitempty"`
	ProfileID         string          `json:"profileId,omitempty"`
	ProfileRevision   int64           `json:"profileRevision,omitempty"`
	HarnessVersion    string          `json:"harnessVersion,omitempty"`
	Model             string          `json:"model,omitempty"`
	Effort            string          `json:"effort,omitempty"`
	Permission        string          `json:"permission,omitempty"`
	OutputSchema      json.RawMessage `json:"outputSchema,omitempty"`

	HybridflowRequirement string `json:"hybridflowRequirement,omitempty"`
}

type CardTestAttempt struct {
	CampaignID          string                    `json:"campaignId,omitempty"`
	VariantID           string                    `json:"variantId,omitempty"`
	Repetition          int                       `json:"repetition,omitempty"`
	CaseFingerprint     string                    `json:"caseFingerprint,omitempty"`
	ResponseFingerprint string                    `json:"responseFingerprint,omitempty"`
	Context             *cardTestContext          `json:"context,omitempty"`
	ContextOmitted      bool                      `json:"contextOmitted,omitempty"`
	ID                  string                    `json:"id"`
	State               string                    `json:"state"`
	StartedAt           time.Time                 `json:"startedAt"`
	ExpiresAt           time.Time                 `json:"expiresAt"`
	DurationMS          *int64                    `json:"durationMs,omitempty"`
	Definition          boards.CardTestDefinition `json:"definition"`
	CardRevision        int64                     `json:"cardRevision"`
	Fingerprint         string                    `json:"fingerprint"`
	Source              string                    `json:"source"`
	RenderedPrompt      string                    `json:"renderedPrompt,omitempty"`
	Configuration       CardTestConfiguration     `json:"configuration"`
	ConversationID      string                    `json:"conversationId,omitempty"`
	ExitCode            *int                      `json:"exitCode,omitempty"`
	Status              string                    `json:"status,omitempty"`
	Output              json.RawMessage           `json:"output,omitempty"`
	Stdout              string                    `json:"stdout,omitempty"`
	Stderr              string                    `json:"stderr,omitempty"`
	Reply               string                    `json:"reply,omitempty"`
	StdoutTruncated     bool                      `json:"stdoutTruncated,omitempty"`
	StderrTruncated     bool                      `json:"stderrTruncated,omitempty"`
	ReplyTruncated      bool                      `json:"replyTruncated,omitempty"`
	CostUSD             *float64                  `json:"costUSD,omitempty"`
	Error               string                    `json:"error,omitempty"`
	Differences         []string                  `json:"differences,omitempty"`
	Review              *CardTestReview           `json:"review,omitempty"`
	Evaluation          *CardTestEvaluation       `json:"evaluation,omitempty"`
}

type CardTestReview struct {
	Verdict string    `json:"verdict"`
	Note    string    `json:"note,omitempty"`
	By      string    `json:"by,omitempty"`
	At      time.Time `json:"at,omitzero"`
}

type CardTestView struct {
	Definition       boards.CardTestDefinition `json:"definition"`
	ContainerProfile string                    `json:"containerProfile"`
	Attempt          *CardTestAttempt          `json:"attempt"`
	Stale            bool                      `json:"stale"`
}

func (r *ChainRunner) cardTestNode(handle, id string) (*boards.BoardContent, boards.FlowNode, error) {
	if r.CardTests == nil || r.Boards == nil {
		return nil, boards.FlowNode{}, boards.ErrNoHybridflowStore("is no test store")
	}
	board, err := r.Boards.Board(handle)
	if err != nil {
		return nil, boards.FlowNode{}, err
	}
	node := board.FlowNode(id)
	if node == nil || !node.IsAI() && node.Type != boards.FlowNodeTypeSystemScript {
		return nil, boards.FlowNode{}, &httpkit.HTTPError{Status: http.StatusNotFound, Msg: "This board has no Script or AI card with that ID."}
	}
	return board, *node, nil
}

func (r *ChainRunner) cardTest(handle, id, test string) (*boards.BoardContent, boards.FlowNode, boards.CardTestDefinition, error) {
	board, node, err := r.cardTestNode(handle, id)
	if err != nil {
		return nil, boards.FlowNode{}, boards.CardTestDefinition{}, err
	}
	if index := slices.IndexFunc(node.Tests, func(def boards.CardTestDefinition) bool { return def.ID == test }); index >= 0 {
		def := node.Tests[index]
		return board, cardWithTestProfile(node, def), def, nil
	}
	return nil, boards.FlowNode{}, boards.CardTestDefinition{}, &httpkit.HTTPError{Status: http.StatusNotFound, Msg: "The test no longer exists on this card."}
}

func cardWithTestProfile(node boards.FlowNode, def boards.CardTestDefinition) boards.FlowNode {
	if def.ContainerProfile != nil {
		node.ContainerProfile = *def.ContainerProfile
	}
	return node
}

func (r *ChainRunner) ViewCardTest(ctx context.Context, actor, handle, id, test string) (CardTestView, error) {
	board, node, def, err := r.cardTest(handle, id, test)
	if err != nil {
		return CardTestView{}, err
	}
	view := CardTestView{Definition: def, ContainerProfile: node.ContainerProfile}
	raw, err := r.CardTests.ReadLatestCardTestAttempt(ctx, id, test, actor)
	if err == nil {
		err = json.Unmarshal(raw, &view.Attempt)
	}
	if err != nil || view.Attempt == nil {
		return view, err
	}
	attempt := view.Attempt
	attempt.markExpired(time.Now())
	if attempt.State == "running" {
		return view, nil
	}
	current := r.prepareCardTest(board, node, def)
	view.Stale = current.attempt.Fingerprint != attempt.Fingerprint
	return view, nil
}

func (r *ChainRunner) StartCardTest(ctx, worker context.Context, owner access.Identity, handle, id, test string, revision int64, profile *string) (*CardTestAttempt, error) {
	board, node, def, err := r.cardTest(handle, id, test)
	if err != nil {
		return nil, err
	}
	if revision != 0 && revision != node.Revision {
		return nil, &httpkit.HTTPError{Status: http.StatusConflict, Msg: "The card changed. Reload it before running the test."}
	}
	if profile != nil && *profile != node.ContainerProfile {
		return nil, &httpkit.HTTPError{Status: http.StatusConflict, Msg: "The execution profile changed. Reload the card before running the test."}
	}
	if reason := r.RunnerRefusal(node); reason != "" {
		return nil, &httpkit.HTTPError{Status: http.StatusConflict, Msg: reason}
	}
	prepared := r.prepareCardTest(board, node, def)
	attemptID := idgen.RandID()
	prepared.start(attemptID, attemptID, cardTestDefaultVariant.ID, 1, 0)
	attempt := prepared.attempt
	plan := CardTestCampaignPlan{
		CardRevision: node.Revision, Repetitions: 1,
		Tests: []CardTestCase{{ID: def.ID, Name: def.Name}}, Variants: []CardTestVariant{cardTestDefaultVariant},
	}
	err = r.CardTests.StartCardTestCampaign(ctx, id, owner.User, boards.CardTestCampaignStart{
		ID: attemptID, Revision: node.Revision, TestIDs: []string{test}, StartedAt: attempt.StartedAt,
		ExpiresAt: attempt.ExpiresAt, Plan: &plan, First: new(prepared.reservation()),
	})
	if err != nil {
		return nil, err
	}
	go func() {
		r.runPreparedCardTest(worker, owner, &prepared)
		r.saveCardTestAttempt(owner.User, prepared.attempt, id)
	}()
	return &attempt, nil
}

func (p *preparedCardTest) start(id, campaign, variant string, repetition int, evaluationTimeout time.Duration) {
	p.attempt.ID, p.attempt.State, p.attempt.StartedAt = id, "running", time.Now().UTC()
	p.attempt.CampaignID, p.attempt.VariantID, p.attempt.Repetition = campaign, variant, repetition
	// Leave time to stop the process and record evidence at the deadline.
	p.attempt.ExpiresAt = p.attempt.StartedAt.Add(p.timeout + evaluationTimeout + time.Minute)
}

func (p *preparedCardTest) reservation() boards.CardTestAttemptStart {
	return boards.CardTestAttemptStart{ID: p.attempt.ID, TestID: p.attempt.Definition.ID, ExpiresAt: p.attempt.ExpiresAt, Evidence: p.attempt}
}

func (r *ChainRunner) runPreparedCardTest(worker context.Context, owner access.Identity, prepared *preparedCardTest) {
	attempt := &prepared.attempt
	ctx, cancel := context.WithDeadline(worker, attempt.StartedAt.Add(prepared.timeout))
	defer cancel()
	err := prepared.err
	if err == nil {
		if prepared.node.IsAI() {
			err = r.executeAITest(ctx, owner, prepared)
		} else {
			err = r.executeScriptTest(ctx, prepared)
		}
	}
	if err == nil {
		prepared.evaluate(ctx)
	}
	switch ctx.Err() {
	case context.DeadlineExceeded:
		err = fmt.Errorf("the test exceeded its %s timeout", prepared.timeout)
	case context.Canceled:
		err = fmt.Errorf("the worker stopped the test")
	}
	if err != nil {
		attempt.State, attempt.Error = "error", err.Error()
	} else if prepared.node.IsAI() && !attempt.ReplyTruncated {
		attempt.ResponseFingerprint = cardTestFingerprint(strings.TrimSpace(attempt.Reply))
	} else if !prepared.node.IsAI() && !attempt.StdoutTruncated {
		attempt.ResponseFingerprint = cardTestFingerprint(attempt.Stdout)
	}
	attempt.DurationMS = new(time.Since(attempt.StartedAt).Milliseconds())
}

func (r *ChainRunner) saveCardTestAttempt(actor string, attempt CardTestAttempt, node string) bool {
	return saveCardTestEvidence(func(ctx context.Context) error {
		return r.CardTests.FinishCardTestAttempt(ctx, node, attempt.ID, actor, &attempt)
	}, "attempt", attempt.ID)
}

func saveCardTestEvidence(write func(context.Context) error, kind, id string) bool {
	var err error
	for range 3 {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		err = write(ctx)
		cancel()
		if err == nil {
			return true
		}
	}
	boards.LogChainRun.Error("could not save card test evidence", "kind", kind, "id", id, "error", err)
	return false
}

func (a *CardTestAttempt) markExpired(now time.Time) {
	if a.State == "running" && now.After(a.ExpiresAt) {
		a.State, a.Error = "error", "The worker did not record a result before the test deadline."
	}
}

func (r *ChainRunner) ReadCardTestAttempt(ctx context.Context, actor, handle, id, attemptID string) (*CardTestAttempt, error) {
	if _, _, err := r.cardTestNode(handle, id); err != nil {
		return nil, err
	}
	raw, err := r.CardTests.ReadCardTestAttempt(ctx, id, attemptID, actor)
	if err != nil {
		return nil, err
	}
	var attempt CardTestAttempt
	if err := json.Unmarshal(raw, &attempt); err != nil {
		return nil, err
	}
	now := time.Now()
	attempt.markExpired(now)
	if attempt.CampaignID != "" && (attempt.State == "running" || attempt.Evaluation != nil && attempt.Evaluation.State == "running") {
		if record, err := r.CardTests.ReadCardTestCampaign(ctx, id, attempt.CampaignID, actor); err == nil &&
			(record.ExpiresAt == nil || !now.Before(*record.ExpiresAt)) {
			if attempt.State == "running" {
				attempt.State, attempt.Error = "error", "The campaign stopped before the worker recorded this result."
			}
			if attempt.Evaluation != nil && attempt.Evaluation.State == "running" {
				attempt.Evaluation.State, attempt.Evaluation.Error = "error", "The campaign stopped before the evaluator recorded a verdict."
			}
		}
	}
	return &attempt, nil
}

func (r *ChainRunner) ReviewCardTest(ctx context.Context, owner access.Identity, handle, id, test, attempt string, review CardTestReview) (*CardTestAttempt, error) {
	if owner.Source == "TURN_TOKEN" {
		return nil, &httpkit.HTTPError{Status: http.StatusForbidden, Msg: "A manual verdict requires the owner."}
	}
	if attempt == "" || (review.Verdict != "passed" && review.Verdict != "failed") {
		return nil, &httpkit.HTTPError{Status: http.StatusBadRequest, Msg: "Select a completed attempt and a verdict of passed or failed."}
	}
	if _, _, err := r.cardTestNode(handle, id); err != nil {
		return nil, err
	}
	review.Note = strings.TrimSpace(review.Note)
	review.At, review.By = time.Now().UTC(), owner.User
	raw, err := r.CardTests.ReviewCardTestAttempt(ctx, id, test, attempt, owner.User, review)
	if err != nil {
		return nil, err
	}
	var result CardTestAttempt
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, fmt.Errorf("could not read the reviewed test attempt: %w", err)
	}
	return &result, nil
}
