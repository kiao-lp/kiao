package boards

import (
	"strings"
	"testing"
)

func TestConversationForm(t *testing.T) {
	const request = "```form\n" + `{"message":"Which?","schema":{"$defs":{"n":{"type":"integer"}},"type":"array","items":{"$ref":"#/$defs/n"}},"uiSchema":{"ui:help":"Pick one"},"initialValue":null}` + "\n```"
	form, prose, err := ParseConversationForm(strings.ReplaceAll("Context.\n\n"+request+"\n", "\n", "\r\n"))
	if err != nil || form == nil || prose != "Context.\n\nWhich?" || string(form.InitialValue) != "null" || string(form.UISchema) != `{"ui:help":"Pick one"}` {
		t.Fatalf("parsed %#v, %q, %v", form, prose, err)
	}
	for _, text := range []string{"ordinary text", "````markdown\n" + request + "\n````", "```json\n{}\n```"} {
		if form, prose, err := ParseConversationForm(text); err != nil || form != nil || prose != text {
			t.Errorf("unexpected form for %q", text)
		}
	}
	for _, text := range []string{
		request + "\n" + request, strings.TrimSuffix(request, "```"), request + "\nafter",
		"```task-status\ndone\n```\n" + request, "```output\n{}\n```\n" + request,
		"```currentWorkflow.a\nx\n```\n" + request,
	} {
		if _, _, err := ParseConversationForm(text); err == nil {
			t.Errorf("accepted conflicting or incomplete form %q", text)
		}
	}
	for _, data := range []string{
		`{"message":"Q"}`, `{"message":"  ","schema":true}`, `{"message":"Q","schema":false}`,
		`{"message":"Q","schema":{"$ref":"https://example.com/s"}}`, `{"message":"Q","schema":{"type":"colour"}}`,
		`{"message":"Q","schema":true,"uiSchema":[]}`, `{"message":"Q","schema":true} {}`,
	} {
		if _, _, err := ParseConversationForm("```form\n" + data + "\n```"); err == nil {
			t.Errorf("accepted invalid form %q", data)
		}
	}
}
