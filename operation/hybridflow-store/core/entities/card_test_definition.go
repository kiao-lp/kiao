package entities

import (
	"encoding/json"
	"regexp"
	"strings"
)

// CardTestDefinition travels with the flow node. Attempts have their own lifetime.
type CardTestDefinition struct {
	ID               string                     `json:"id"`
	Name             string                     `json:"name"`
	Description      string                     `json:"description,omitempty"`
	Input            json.RawMessage            `json:"input,omitempty"`
	Variables        map[string]json.RawMessage `json:"variables,omitempty"`
	ContainerProfile *string                    `json:"containerProfile,omitempty"`
	Expect           CardTestExpectations       `json:"expect,omitzero"`
}

type CardTestExpectations struct {
	Schema   json.RawMessage `json:"schema,omitempty"`
	Output   json.RawMessage `json:"output,omitempty"`
	CEL      []string        `json:"cel,omitempty"`
	ExitCode *int            `json:"exitCode,omitempty"`
	Status   string          `json:"status,omitempty"`
	Criteria string          `json:"criteria,omitempty"`
}

var cardTestID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$`)

func (t FlowNodeType) SupportsTests() bool { return t == FlowNodeAI || t == FlowNodeSystemScript }

func ValidateCardTests(kind FlowNodeType, tests []CardTestDefinition) error {
	if len(tests) == 0 {
		return nil
	}
	if !kind.SupportsTests() {
		return Invalidf("tests belong on Script and AI cards")
	}
	encoded, err := json.Marshal(tests)
	if err != nil || len(encoded) > 256<<10 {
		return Invalidf("a card can hold up to 256 KiB of test definitions")
	}
	ids, names := map[string]bool{}, map[string]bool{}
	for i := range tests {
		test := &tests[i]
		test.Name = strings.TrimSpace(test.Name)
		name := strings.ToLower(test.Name)
		if !cardTestID.MatchString(test.ID) || ids[test.ID] {
			return Invalidf("each test needs a unique alphanumeric ID")
		}
		if name == "" || names[name] {
			return Invalidf("each test needs a unique name")
		}
		ids[test.ID], names[name] = true, true
		if _, exists := test.Variables["id"]; exists {
			return Invalidf("test %q cannot override the context ID", test.Name)
		}
		if _, exists := test.Variables["name"]; exists {
			return Invalidf("test %q cannot override the context name", test.Name)
		}
		test.Expect.Criteria = strings.TrimSpace(test.Expect.Criteria)
		if len(test.Expect.Criteria) > 4096 {
			return Invalidf("test %q can have up to 4096 bytes of evaluation criteria", test.Name)
		}
		if code := test.Expect.ExitCode; code != nil && (kind != FlowNodeSystemScript || *code < 0 || *code > 255) {
			return Invalidf("test %q needs a script exit code between 0 and 255", test.Name)
		}
		if status := test.Expect.Status; status != "" && (kind != FlowNodeAI || status != "done" && status != "blocked" && status != "error") {
			return Invalidf("test %q needs an AI status of done, blocked or error", test.Name)
		}
	}
	return nil
}
