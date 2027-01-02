package vibe

import (
	"encoding/json"
	"errors"

	api "kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/harnesses/protocol"
)

type permission struct {
	id          json.RawMessage
	allow, deny string
}

func (d *driver) request(id json.RawMessage, method string, raw json.RawMessage) error {
	var p struct {
		SessionID string
		ToolCall  toolCall
		Options   []struct{ OptionID, Kind string }
	}
	if json.Unmarshal(raw, &p) != nil || p.SessionID != d.session || d.session == "" {
		return d.send(map[string]any{"id": id, "error": map[string]any{"code": -32602, "message": "Invalid session request"}})
	}
	d.flush()
	key := "vibe-" + string(id)
	request := permission{id: id}
	ask := &api.HarnessAsk{ID: key}
	switch method {
	case "session/request_permission":
		// Vibe usually references the call already sent in session/update.
		tool := p.ToolCall
		if original, ok := d.reply.tools[tool.ToolCallID]; ok {
			if tool.RawInput == nil {
				tool.RawInput = original.RawInput
			}
			if tool.Meta.Name == "" {
				tool.Meta.Name = original.name()
			}
			if tool.Title == "" {
				tool.Title = original.Title
			}
		}
		ask.Tool, ask.ToolUseID, ask.Description = tool.name(), tool.ToolCallID, tool.Title
		ask.Input, ask.InputSummary = tool.RawInput, protocol.PermissionInputSummary(tool.RawInput)
		// A Dashboard decision never grants permission to future calls.
		for _, o := range p.Options {
			switch o.Kind {
			case "allow_once":
				request.allow = o.OptionID
			case "reject_once":
				request.deny = o.OptionID
			}
		}
		if request.allow == "" {
			return d.send(map[string]any{"id": id, "result": request.result(api.AskDecision{})})
		}
	case "elicitation/create":
		return d.send(map[string]any{"id": id, "result": map[string]string{"action": "decline"}})
	default:
		return d.send(map[string]any{"id": id, "error": map[string]any{"code": -32601, "message": "Unsupported client method"}})
	}
	d.mu.Lock()
	if _, seen := d.pending[key]; seen {
		d.mu.Unlock()
		return errors.New("Mistral Vibe repeated a pending request.")
	}
	d.pending[key] = request
	d.mu.Unlock()
	d.events <- api.HarnessEvent{Kind: api.EventAsk, Ask: ask}
	return nil
}

func (d *driver) Answer(key string, decision api.AskDecision) error {
	d.mu.Lock()
	request, ok := d.pending[key]
	delete(d.pending, key)
	d.mu.Unlock()
	if !ok {
		return errors.New("This Mistral Vibe request is no longer pending.")
	}
	return d.send(map[string]any{"id": request.id, "result": request.result(decision)})
}

func (p permission) result(decision api.AskDecision) any {
	option := p.deny
	if decision.Allow {
		option = p.allow
	}
	outcome := map[string]string{"outcome": "cancelled"}
	if option != "" {
		outcome = map[string]string{"outcome": "selected", "optionId": option}
	}
	return map[string]any{"outcome": outcome}
}
