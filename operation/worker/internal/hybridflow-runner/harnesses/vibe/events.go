package vibe

import (
	"encoding/json"
	"errors"
	"strings"

	api "kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/harnesses/protocol"
)

type toolCall struct {
	ToolCallID, Title, Kind, Status string
	RawInput, RawOutput             any
	Meta                            struct {
		Name string `json:"tool_name"`
	} `json:"_meta"`
}

func (t toolCall) name() string {
	return protocol.OrDefault(t.Meta.Name, protocol.OrDefault(t.Kind, protocol.OrDefault(t.Title, "tool")))
}

// The worker publishes immutable blocks. Reassemble ACP deltas up to the next
// message, tool or final result, retaining the message ID for a later fork.
type reply struct {
	kind, id string
	text     strings.Builder
	tools    map[string]toolCall
}

func (d *driver) flush() {
	r := &d.reply
	if r.text.Len() == 0 {
		return
	}
	d.events <- api.HarnessEvent{Kind: api.EventBlock, MessageID: r.id, Block: api.TurnBlock{Kind: r.kind, Text: r.text.String()}}
	r.text.Reset()
}

func (d *driver) update(raw json.RawMessage) error {
	var params struct {
		SessionID string
		Update    struct {
			SessionUpdate, MessageID string
			Content                  json.RawMessage
			toolCall
		}
	}
	if json.Unmarshal(raw, &params) != nil {
		return errors.New("Mistral Vibe returned an invalid session update.")
	}
	if params.SessionID != d.session {
		return nil
	}
	u := params.Update
	switch u.SessionUpdate {
	case "agent_message_chunk", "agent_thought_chunk":
		var content struct{ Type, Text string }
		if json.Unmarshal(u.Content, &content) != nil || content.Type != "text" {
			return nil
		}
		kind := api.BlockKindText
		if u.SessionUpdate == "agent_thought_chunk" {
			kind = api.BlockKindThinking
		}
		if d.reply.kind != kind || u.MessageID != d.reply.id {
			d.flush()
			d.reply.kind, d.reply.id = kind, u.MessageID
		}
		d.reply.text.WriteString(content.Text)
	case "tool_call", "tool_call_update":
		d.flush()
		if d.reply.tools == nil {
			d.reply.tools = map[string]toolCall{}
		}
		if _, known := d.reply.tools[u.ToolCallID]; !known && u.SessionUpdate == "tool_call" {
			d.reply.tools[u.ToolCallID] = u.toolCall
			d.events <- api.HarnessEvent{Kind: api.EventBlock, Block: api.TurnBlock{
				Kind: api.BlockKindToolUse, Name: u.name(), ToolUseID: u.ToolCallID,
				Input: api.SummarizeToolInput(u.RawInput), Detail: protocol.PermissionInputSummary(u.RawInput),
			}}
		}
		if u.Status == "completed" || u.Status == "failed" {
			delete(d.reply.tools, u.ToolCallID)
			var parts []struct{ Content struct{ Text string } }
			_ = json.Unmarshal(u.Content, &parts)
			var texts []string
			for _, p := range parts {
				if p.Content.Text != "" {
					texts = append(texts, p.Content.Text)
				}
			}
			result := strings.Join(texts, "\n")
			if result == "" {
				result = protocol.ResultSummary(u.RawOutput)
			}
			d.events <- api.HarnessEvent{Kind: api.EventToolResult, ToolUseID: u.ToolCallID, ToolResult: protocol.CutRunes(result, protocol.MaxBlockResultChars), ToolIsError: u.Status == "failed"}
		}
	}
	return nil
}

// KIAO bookmarks the assistant reply. Vibe forks through the turn of the
// corresponding user entry. Only load that history when resolving a bookmark,
// and never publish the replay as part of the new answer.
func (d *driver) matchFork(raw json.RawMessage) {
	var p struct {
		SessionID string
		Update    struct{ SessionUpdate, MessageID string }
	}
	if d.forkUser != "" || json.Unmarshal(raw, &p) != nil || p.SessionID != d.run.SessionID {
		return
	}
	switch p.Update.SessionUpdate {
	case "user_message_chunk":
		d.replayUser = p.Update.MessageID
	case "agent_message_chunk", "agent_thought_chunk":
		if p.Update.MessageID == d.run.ResumeAt {
			d.forkUser = d.replayUser
		}
	}
}
