package turns

import (
	"encoding/json"
	"testing"

	"kiao/worker/internal/hybridflow-runner/boards"
)

func TestFormPromptPreservesValueAndDistinguishesDismissal(t *testing.T) {
	form := &boards.ConversationForm{Schema: json.RawMessage("true")}
	for _, value := range []string{"null", "false", "0", `""`, `{"a":[1,{"b":true}]}`} {
		got, err := formPrompt(form, Command{Status: "submitted", Value: json.RawMessage(value)})
		if err != nil || got != "Form response:\n"+`{"status":"submitted","value":`+value+"}" {
			t.Errorf("%s: %q, %v", value, got, err)
		}
	}
	if got, err := formPrompt(form, Command{Status: "dismissed"}); err != nil || got != "Form response:\n"+`{"status":"dismissed"}` {
		t.Fatalf("dismissal = %q, %v", got, err)
	}
	form.Schema = json.RawMessage(`{"type":"integer","minimum":3}`)
	for _, msg := range []Command{{}, {Status: "submitted"}, {Status: "dismissed", Value: json.RawMessage("null")}, {Status: "submitted", Value: json.RawMessage("2")}} {
		if _, err := formPrompt(form, msg); err == nil {
			t.Errorf("accepted %+v", msg)
		}
	}
}
