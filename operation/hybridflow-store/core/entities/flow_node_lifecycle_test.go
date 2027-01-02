package entities

import (
	"encoding/json"
	"os"
	"slices"
	"testing"
)

func TestFlowNodeLifecycleContract(t *testing.T) {
	data, err := os.ReadFile("../../../../testdata/hybridflow/node-lifecycle.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Types        []FlowNodeType
		Configurable bool
		ByDefault    bool
		Statuses     []FlowNodeStatus
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	var seen []FlowNodeType
	for _, rule := range cases {
		for _, kind := range rule.Types {
			seen = append(seen, kind)
			t.Run(string(kind), func(t *testing.T) {
				if kind.ConfigurableRepeatability() != rule.Configurable || kind.Repeatable(false) != rule.ByDefault ||
					kind.Repeatable(true) != (rule.ByDefault || rule.Configurable) {
					t.Errorf("wrong repeatability for %q", kind)
				}
				for status := range flowNodeStatuses {
					if kind.AllowsStatus(status) != slices.Contains(rule.Statuses, status) {
						t.Errorf("wrong eligibility for status %q", status)
					}
				}
			})
		}
	}
	slices.Sort(seen)
	if !slices.Equal(seen, SupportedFlowNodeTypes()) {
		t.Errorf("flow node types covered = %v", seen)
	}
}
