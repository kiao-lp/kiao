package boards

import (
	"encoding/json"
	"os"
	"testing"
)

func TestConnectionError(t *testing.T) {
	data, err := os.ReadFile("../../../../../testdata/hybridflow/connections.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name string
		BoardContent
		Checks []struct {
			Root        string
			WorkerIssue string
		}
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, tc := range cases {
		t.Run(tc.Name, func(t *testing.T) {
			for _, check := range tc.Checks {
				err := tc.ConnectionError(check.Root)
				var issue string
				if err != nil {
					issue = err.Error()
				}
				if issue != check.WorkerIssue {
					t.Errorf("root %q: got %q, want %q", check.Root, issue, check.WorkerIssue)
				}
			}
		})
	}
}

func TestActiveBoardKeepsStoredRoutesAndLimiterPositions(t *testing.T) {
	var stored BoardContent
	if err := json.Unmarshal([]byte(`{"flowNodes":[
		{"id":"hidden","archived":true},{"id":"exit","type":"human"},
		{"id":"limit","type":"limiter","onSuccess":{"flowNodes":["hidden","exit"]}},
		{"id":"gateway","type":"exclusive-gateway","onSuccess":{"flowNodes":["hidden","exit"]},
		 "routes":[{"condition":"false","flowNode":"hidden"},{"condition":"true","flowNode":"exit"}]}
	]}`), &stored); err != nil {
		t.Fatal(err)
	}
	active := stored.Active()
	if len(active.FlowNodes) != 3 || len(active.FlowNode("limit").OnSuccess.FlowNodes) != 0 {
		t.Fatalf("unexpected active nodes: %+v", active.FlowNodes)
	}
	gateway := active.FlowNode("gateway")
	if len(gateway.OnSuccess.FlowNodes) != 1 || len(gateway.Routes) != 1 || gateway.Routes[0].FlowNode != "exit" {
		t.Fatalf("unexpected gateway: %+v", gateway)
	}
	if len(stored.FlowNode("gateway").Routes) != 2 || len(stored.FlowNode("limit").OnSuccess.FlowNodes) != 2 {
		t.Fatal("projection changed the stored graph")
	}
}
