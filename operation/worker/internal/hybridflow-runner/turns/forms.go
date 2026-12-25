package turns

import (
	"encoding/json"
	"errors"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/hybridflow-runner/boards"
	"kiao/worker/internal/hybridflow-runner/conversations"
	turnevents "kiao/worker/internal/hybridflow-runner/turns/events"
)

// The request ID is scoped to this conversation. Run and task identity always
// come from the recorded question, even after the issuing process has exited.
func (h *Engine) HandleFormReply(c *turnevents.Client, id access.Identity, msg Command) {
	conversationID := msg.ConversationID
	refuse := func(message string) {
		h.EmitTo(c, conversationID, turnevents.ErrorFrame(conversationID, turnevents.ErrCodeFormReply, message))
	}
	meta, err := h.store.Get(conversationID)
	if err != nil || (meta.Owner != "" && id.User != "" && id.User != meta.Owner) || !h.mayAct(conversationID, id) {
		refuse("Only the owner of this conversation can answer the form.")
		return
	}
	record, err := h.store.PendingForm(conversationID, msg.RequestID)
	if err != nil {
		refuse(conversations.ErrFormClosed.Error())
		return
	}
	prompt, err := formPrompt(record.Form, msg)
	if err != nil {
		refuse(err.Error())
		return
	}
	h.subscribe(c, conversationID)
	req := TurnRequest{ConversationID: conversationID, Prompt: prompt, FormReplyTo: record.TurnID,
		Board: record.Board, FlowNodeID: record.FlowNodeID, RunID: record.RunID}
	if record.RunID != "" {
		if h.ChainRunner == nil {
			refuse("The runner for this task is unavailable. Try again when it is connected.")
		} else if err := h.ChainRunner.ResumeWithPrompt(id, record.RunID, req, refuse); err != nil {
			refuse(err.Error())
		}
		return
	}
	h.StartTurnFor(c, id, req)
}

func formPrompt(form *boards.ConversationForm, msg Command) (string, error) {
	switch {
	case msg.Status == "dismissed" && msg.Value == nil:
	case msg.Status == "submitted" && msg.Value != nil:
		contract, err := boards.CompileOutput(form.Schema)
		if err != nil || contract.Validate(msg.Value) != nil {
			return "", errors.New("The answer does not match the requested form. Check the fields and try again.")
		}
	default:
		return "", errors.New("Send a value or dismiss the form.")
	}
	response, err := json.Marshal(struct {
		Status string          `json:"status"`
		Value  json.RawMessage `json:"value,omitempty"`
	}{msg.Status, msg.Value})
	if err != nil {
		return "", errors.New("The answer could not be read. Check the JSON and try again.")
	}
	return "Form response:\n" + string(response), nil
}
