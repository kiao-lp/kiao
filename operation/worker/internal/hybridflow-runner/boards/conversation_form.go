package boards

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
)

// ConversationForm describes one value. RawMessage preserves explicit nulls, numbers
// and arbitrary presentation options without coercing them to a list of strings.
type ConversationForm struct {
	Message      string          `json:"message"`
	Schema       json.RawMessage `json:"schema"`
	UISchema     json.RawMessage `json:"uiSchema,omitempty"`
	InitialValue json.RawMessage `json:"initialValue,omitempty"`
}

// ParseConversationForm reads only the final assistant text. A surrounding fence
// can quote an example without opening a form.
func ParseConversationForm(text string) (*ConversationForm, string, error) {
	if !strings.Contains(text, "form") {
		return nil, text, nil
	}
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	var request *codeFence
	var completion bool
	for _, block := range codeFences(lines) {
		switch {
		case block.label == "form":
			if request != nil || block.end < 0 {
				return nil, "", errors.New("The agent sent an incomplete form or more than one form. Ask it to send one complete form.")
			}
			request = &block
		case block.label == taskStatusLabel || block.label == "output" || workflowLabel.MatchString(block.label):
			completion = true
		}
	}
	if request == nil {
		return nil, text, nil
	}
	if completion || strings.TrimSpace(strings.Join(lines[request.end+1:], "\n")) != "" {
		return nil, "", errors.New("The agent mixed a form with a result or further instructions. Ask it to end its reply with just the form.")
	}
	var form ConversationForm
	data := strings.Join(lines[request.start+1:request.end], "\n")
	decoder := json.NewDecoder(strings.NewReader(data))
	decoder.DisallowUnknownFields()
	if !json.Valid([]byte(data)) || decoder.Decode(&form) != nil || strings.TrimSpace(form.Message) == "" ||
		(len(form.UISchema) != 0 && form.UISchema[0] != '{') {
		return nil, "", errors.New("The agent sent an invalid form. Ask it to check the message, schema and presentation options.")
	}
	if _, err := CompileOutput(form.Schema); err != nil || bytes.Equal(form.Schema, []byte("false")) {
		return nil, "", errors.New("The form schema is unavailable. Ask the agent for a valid JSON Schema with only local references.")
	}
	// Keep a readable question in history when the interactive card is gone.
	prose := strings.TrimSpace(strings.Join(lines[:request.start], "\n"))
	if prose != "" && prose != form.Message {
		prose += "\n\n"
	} else {
		prose = ""
	}
	return &form, prose + form.Message, nil
}
