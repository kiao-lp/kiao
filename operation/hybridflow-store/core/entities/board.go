// Package entities defines the domain types for hybridflow-store.
package entities

import "time"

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
	Status    FlowNodeStatus
	LinkStyle BoardLinkStyle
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
