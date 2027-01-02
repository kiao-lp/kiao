package boards

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

const CardTestReplyInstructions = "This is a single Hybridflow task turn. Respond in your final message. " +
	"To return JSON, include it in one fenced output block. You may give the task status in one fenced task-status block " +
	"containing done, blocked or error. Omitting the status means done."

type CardTestDefinition struct {
	ID               string                     `json:"id"`
	Name             string                     `json:"name"`
	Description      string                     `json:"description,omitempty"`
	Input            json.RawMessage            `json:"input,omitempty"`
	Variables        map[string]json.RawMessage `json:"variables,omitempty"`
	ContainerProfile *string                    `json:"containerProfile,omitempty"`
	Expect           CardTestExpectations       `json:"expect,omitzero"`
}

type CardTestExpectations struct {
	Schema   json.RawMessage `json:"schema,omitempty"`
	Output   json.RawMessage `json:"output,omitempty"`
	CEL      []string        `json:"cel,omitempty"`
	ExitCode *int            `json:"exitCode,omitempty"`
	Status   string          `json:"status,omitempty"`
	Criteria string          `json:"criteria,omitempty"`
}

// CardTestCampaignStart reserves history against a saved card revision.
type CardTestCampaignStart struct {
	ID        string                `json:"id"`
	Revision  int64                 `json:"revision"`
	TestIDs   []string              `json:"testIds"`
	StartedAt time.Time             `json:"startedAt"`
	ExpiresAt time.Time             `json:"expiresAt"`
	Plan      any                   `json:"plan"`
	First     *CardTestAttemptStart `json:"first,omitempty"`
}

type CardTestAttemptStart struct {
	ID        string    `json:"id"`
	TestID    string    `json:"testId"`
	ExpiresAt time.Time `json:"expiresAt"`
	Evidence  any       `json:"evidence"`
}

type CardTestCampaignRecord struct {
	ID          string            `json:"id"`
	Cursor      int64             `json:"cursor"`
	StartedAt   time.Time         `json:"startedAt"`
	ExpiresAt   *time.Time        `json:"expiresAt"`
	QuickTestID string            `json:"quickTestId,omitempty"`
	Plan        json.RawMessage   `json:"plan"`
	Completed   int               `json:"completed"`
	Attempts    []json.RawMessage `json:"attempts,omitempty"`
}

func testArchivePath(node string) string {
	return "/internal/card-test-campaigns/" + url.PathEscape(node)
}

func (s *HybridflowStore) StartCardTestCampaign(ctx context.Context, node, actor string, start CardTestCampaignStart) error {
	_, err := s.requestContext(ctx, http.MethodPost, testArchivePath(node), actor, start)
	return err
}

func (s *HybridflowStore) ListCardTestCampaigns(ctx context.Context, node, actor string, before int64) ([]CardTestCampaignRecord, error) {
	var records []CardTestCampaignRecord
	raw, err := s.requestContext(ctx, http.MethodGet, testArchivePath(node)+"?before="+strconv.FormatInt(before, 10), actor, nil)
	if err == nil {
		err = json.Unmarshal(raw, &records)
	}
	return records, err
}

func (s *HybridflowStore) ReadCardTestCampaign(ctx context.Context, node, campaign, actor string) (CardTestCampaignRecord, error) {
	var record CardTestCampaignRecord
	raw, err := s.requestContext(ctx, http.MethodGet, testArchivePath(node)+"/campaigns/"+url.PathEscape(campaign), actor, nil)
	if err == nil {
		err = json.Unmarshal(raw, &record)
	}
	return record, err
}

func (s *HybridflowStore) FinishCardTestCampaign(ctx context.Context, node, campaign, actor string) error {
	_, err := s.requestContext(ctx, http.MethodPut, testArchivePath(node)+"/campaigns/"+url.PathEscape(campaign), actor, nil)
	return err
}

func (s *HybridflowStore) StartCampaignAttempt(ctx context.Context, node, campaign, actor string, start CardTestAttemptStart) error {
	_, err := s.requestContext(ctx, http.MethodPost, testArchivePath(node)+"/campaigns/"+url.PathEscape(campaign)+"/attempts", actor, start)
	return err
}

func (s *HybridflowStore) ReadLatestCardTestAttempt(ctx context.Context, node, test, actor string) (json.RawMessage, error) {
	return s.requestContext(ctx, http.MethodGet, testArchivePath(node)+"/latest/"+url.PathEscape(test), actor, nil)
}

func (s *HybridflowStore) ReadCardTestAttempt(ctx context.Context, node, attempt, actor string) (json.RawMessage, error) {
	return s.requestContext(ctx, http.MethodGet, testArchivePath(node)+"/attempts/"+url.PathEscape(attempt), actor, nil)
}

func (s *HybridflowStore) FinishCardTestAttempt(ctx context.Context, node, attempt, actor string, evidence any) error {
	_, err := s.requestContext(ctx, http.MethodPut, testArchivePath(node)+"/attempts/"+url.PathEscape(attempt), actor, evidence)
	return err
}

func (s *HybridflowStore) FinishCardTestEvaluation(ctx context.Context, node, attempt, actor string, evaluation any) error {
	_, err := s.requestContext(ctx, http.MethodPut, testArchivePath(node)+"/attempts/"+url.PathEscape(attempt)+"/evaluation", actor, evaluation)
	return err
}

func (s *HybridflowStore) ReviewCardTestAttempt(ctx context.Context, node, test, attempt, actor string, review any) (json.RawMessage, error) {
	return s.requestContext(ctx, http.MethodPatch, testArchivePath(node)+"/attempts/"+url.PathEscape(attempt), actor, map[string]any{
		"testId": test, "review": review,
	})
}
