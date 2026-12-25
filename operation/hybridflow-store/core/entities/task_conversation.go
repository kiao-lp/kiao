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

// ConversationEdit changes one membership without replacing other conversations.
type ConversationEdit struct {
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

func (e ConversationEdit) Validate() error {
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
		return Invalidf("unknown conversation action %q", e.Action)
	}
}

// ConversationLinks keeps the optional primary separate from board or task membership.
type ConversationLinks struct {
	Primary   string
	Secondary []string
}

func NewConversationLinks(primary string, ids []string) ConversationLinks {
	secondary := slices.DeleteFunc(slices.Clone(ids), func(id string) bool { return id == "" || id == primary })
	slices.Sort(secondary)
	return ConversationLinks{Primary: primary, Secondary: slices.Compact(secondary)}
}

func (c ConversationLinks) IDs() []string {
	ids := make([]string, 0, len(c.Secondary)+1)
	if c.Primary != "" {
		ids = append(ids, c.Primary)
	}
	return append(ids, c.Secondary...)
}

func (c ConversationLinks) Contains(id string) bool {
	return id != "" && (id == c.Primary || slices.Contains(c.Secondary, id))
}

func (c ConversationLinks) Apply(primary *string, edit *ConversationEdit) (ConversationLinks, error) {
	if primary != nil {
		// A runner or legacy client replaces just the primary link.
		return NewConversationLinks(*primary, c.Secondary), nil
	}
	if edit == nil {
		return c, nil
	}
	ids := c.IDs()
	if (edit.Action == PromoteConversation || edit.Action == DemoteConversation) && !c.Contains(edit.ID) {
		return c, Conflictf("conversation %s is no longer linked", edit.ID)
	}
	switch edit.Action {
	case ForkConversation:
		if !c.Contains(edit.SourceID) {
			return c, Conflictf("the source conversation is no longer linked here")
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
	return NewConversationLinks(c.Primary, ids), nil
}
