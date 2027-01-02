package entities

import (
	"encoding/json"
	"regexp"
	"time"
)

// A workflow groups flow nodes. Membership lives
// on each flow node, with at most one group of the matching kind. Bounds derive from
// members: dragging moves them; deleting a group leaves its members in place.
type Workflow struct {
	ID      string
	BoardID string
	Name    string
	ContextGroup
	CreatedAt time.Time
	UpdatedAt time.Time
	// Revision increments on every write and supports conditional updates.
	Revision int64
}

// WorkflowUpdate merges named values into the workflow used by a play.
type WorkflowUpdate struct {
	ID     string
	Values map[string]json.RawMessage
}

var workflowField = regexp.MustCompile("^[^\\s\\p{Z}.{}`]+$")

func (u WorkflowUpdate) Validate() error {
	if !ValidID(u.ID) || len(u.Values) == 0 {
		return Invalidf("workflow updates need a workflow id and at least one field")
	}
	for field, value := range u.Values {
		if err := validateWritableGroupField(field); err != nil {
			return err
		}
		if !workflowField.MatchString(field) || !json.Valid(value) {
			return Invalidf("invalid workflow field or value for %q", field)
		}
	}
	return nil
}

type WorkflowPatch struct {
	Name *string
	ContextGroupPatch
}
