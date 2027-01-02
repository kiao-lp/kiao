package entities

import (
	"encoding/json"
	"time"
)

// The worker owns the plan and evidence formats. The store owns their lifetime and reservations.
type CardTestCampaignStart struct {
	ID        string                `json:"id"`
	Revision  int64                 `json:"revision"`
	TestIDs   []string              `json:"testIds"`
	StartedAt time.Time             `json:"startedAt"`
	ExpiresAt time.Time             `json:"expiresAt"`
	Plan      json.RawMessage       `json:"plan"`
	First     *CardTestAttemptStart `json:"first,omitempty"`
}

type CardTestAttemptStart struct {
	ID        string          `json:"id"`
	TestID    string          `json:"testId"`
	ExpiresAt time.Time       `json:"expiresAt"`
	Evidence  json.RawMessage `json:"evidence"`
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
