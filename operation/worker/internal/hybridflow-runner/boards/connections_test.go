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
