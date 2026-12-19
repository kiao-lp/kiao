package entities

import (
	"slices"
	"strings"
)

// ConversationTask identifies a linked task by stable board handle and flow node ID.
type ConversationTask struct {
	Board            string
	FlowNodeID       string
	Title            string
	ContainerProfile string
}

// TaskConversationEdit changes one membership without replacing other conversations.
type TaskConversationEdit struct {
	ID     string
	Action string
	// A fork inherits membership from SourceID and may take over playback.
	BoardID          string
	SourceID         string
	Primary          bool
	ContainerProfile string
}

const (
	AddConversation     = "add"
	PromoteConversation = "promote"
	DemoteConversation  = "demote"
	UnlinkConversation  = "unlink"
	ForkConversation    = "fork"
)

func (e TaskConversationEdit) Validate() error {
	if strings.TrimSpace(e.ID) == "" {
		return Invalidf("a conversation ID is required")
	}
	switch e.Action {
	case ForkConversation:
		if strings.TrimSpace(e.SourceID) == "" || e.SourceID == e.ID {
			return Invalidf("a fork requires a distinct source conversation")
		}
		return nil
	case AddConversation, PromoteConversation, DemoteConversation, UnlinkConversation:
		return nil
	default:
		return Invalidf("unknown task conversation action %q", e.Action)
	}
}

// TaskConversations keeps playback selection separate from membership.
type TaskConversations struct {
	Primary   string
	Secondary []string
}

func NewTaskConversations(primary string, ids []string) TaskConversations {
	secondary := slices.DeleteFunc(slices.Clone(ids), func(id string) bool { return id == "" || id == primary })
	slices.Sort(secondary)
	return TaskConversations{Primary: primary, Secondary: slices.Compact(secondary)}
}

func (c TaskConversations) IDs() []string {
	ids := make([]string, 0, len(c.Secondary)+1)
	if c.Primary != "" {
		ids = append(ids, c.Primary)
	}
	return append(ids, c.Secondary...)
}

func (c TaskConversations) Contains(id string) bool {
	return id != "" && (id == c.Primary || slices.Contains(c.Secondary, id))
}

func (c TaskConversations) Apply(primary *string, edit *TaskConversationEdit) (TaskConversations, error) {
	if primary != nil {
		// A runner or legacy client replaces just the primary link.
		return NewTaskConversations(*primary, c.Secondary), nil
	}
	if edit == nil {
		return c, nil
	}
	ids := c.IDs()
	if (edit.Action == PromoteConversation || edit.Action == DemoteConversation) && !c.Contains(edit.ID) {
		return c, Conflictf("conversation %s is no longer linked to the task", edit.ID)
	}
	switch edit.Action {
	case ForkConversation:
		if !c.Contains(edit.SourceID) {
			return c, Conflictf("the source conversation is no longer linked to this task")
		}
		if edit.Primary {
			c.Primary = edit.ID
		}
		ids = append(ids, edit.ID)
	case AddConversation:
		ids = append(ids, edit.ID)
	case PromoteConversation:
		c.Primary = edit.ID
	case UnlinkConversation:
		ids = slices.DeleteFunc(ids, func(id string) bool { return id == edit.ID })
		fallthrough
	case DemoteConversation:
		if c.Primary == edit.ID {
			c.Primary = ""
		}
	}
	return NewTaskConversations(c.Primary, ids), nil
}
