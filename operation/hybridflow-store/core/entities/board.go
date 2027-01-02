// Package entities defines the domain types for hybridflow-store.
package entities

import (
	"cmp"
	"time"
)

// BoardLinkStyle controls how Dashboard draws successor links on a board.
type BoardLinkStyle string

const (
	LinkCurves   BoardLinkStyle = "curves"
	LinkLanes    BoardLinkStyle = "lanes"
	LinkStraight BoardLinkStyle = "straight"
)

func (s BoardLinkStyle) Valid() bool {
	return s == LinkCurves || s == LinkLanes || s == LinkStraight
}

// Board is the aggregate root; flow nodes are written independently with their own
// revisions so concurrent edits to different flow nodes do not conflict.
type Board struct {
	ContextGroup
	ID   string
	Name string
	// Status is set explicitly for the board, independently of its flow nodes.
	Status          FlowNodeStatus
	LinkStyle       BoardLinkStyle
	ShowStatuses    bool
	ShowAgents      bool
	ShowSchemaLinks bool
	AIDefaults      AIDefaults
	Conversations   ConversationLinks
	// Slug is the unique public URL handle. It can be edited independently of the name.
	Slug      string
	CreatedAt time.Time
	UpdatedAt time.Time
	Revision  int64
	// ArchivedAt is zero for a live board. Boards are never deleted automatically.
	ArchivedAt time.Time
	FolderID   string
}

// BoardContents holds a board and its members at the same instant.
type BoardContents struct {
	Board     Board
	Workflows []Workflow
	FlowNodes []FlowNode
}

func (b *Board) Archived() bool { return !b.ArchivedAt.IsZero() }

// AIDefaults are copied once. Each task keeps its own settings after creation.
type AIDefaults struct {
	AgentSelection
	Effort     string `json:"effort,omitempty"`
	Permission string `json:"permission,omitempty"`
}

// Keep an explicit selection together. A different harness or model can offer different efforts.
func (d AIDefaults) Apply(s TaskSettings) TaskSettings {
	s.Permission = cmp.Or(s.Permission, d.Permission)
	if s.Agent != "" && s.Agent != d.Agent || s.Harness != "" && s.Harness != d.Harness {
		return s
	}
	s.Agent = cmp.Or(s.Agent, d.Agent)
	s.Harness = cmp.Or(s.Harness, d.Harness)
	if s.ProfileID != "" && s.ProfileID != d.ProfileID {
		return s
	}
	s.ProfileID = cmp.Or(s.ProfileID, d.ProfileID)
	if s.Model == "" || s.Model == d.Model {
		s.Model = cmp.Or(s.Model, d.Model)
		s.Effort = cmp.Or(s.Effort, d.Effort)
	}
	return s
}
