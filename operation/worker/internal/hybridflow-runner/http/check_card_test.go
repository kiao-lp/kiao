package runnerhttp

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"testing"

	"kiao/worker/internal/hybridflow-runner/playback"
)

func TestCardCheckReportsStoredTaskRevisionAndValidatesItsOutput(t *testing.T) {
	rt := newRunnerTest(t, `{"flowNodes":[{"id":"schema","type":"value","valueType":"json-schema","value":{"type":["boolean","null"]}},{"id":"human","type":"human","status":"todo","revision":7,"inputType":"incoming","outputType":"schema"}]}`)
	for _, sample := range []struct {
		output string
		valid  bool
	}{{"false", true}, {"null", true}, {"3", false}} {
		out, err := rt.runner.CheckCard(context.Background(), rt.handle, "human", playback.CardCheckRequest{Output: json.RawMessage(sample.output)})
		if err != nil {
			t.Fatal(err)
		}
		if out.InputType != "incoming" || out.OutputType != "schema" || out.Revision != 7 || out.Status != "todo" || (len(out.Issues) == 0) != sample.valid {
			t.Fatalf("check for %s = %+v", sample.output, out)
		}
	}
}

func TestCardCheckInspectsUnreachableRoutesWithoutPlaying(t *testing.T) {
	for _, tc := range []struct{ second, issue string }{{"input.missing(", "route 2"}, {"7", "expected a boolean"}, {"false", ""}} {
		rt := newRunnerTest(t, exclusiveGatewayBoard("", `[{"condition":"true","flowNode":"left"},{"condition":`+strconv.Quote(tc.second)+`,"flowNode":"right"}]`))
		req := playback.CardCheckRequest{Input: json.RawMessage(`{"issue":"K-4"}`), Text: []string{"{{input.issue}}"}, EvaluateRoutes: true}
		out, err := rt.runner.CheckCard(context.Background(), rt.handle, "decision", req)
		if err != nil {
			t.Fatal(err)
		}
		if len(out.Rendered) != 1 || out.Rendered[0] != "K-4" {
			t.Fatalf("rendered %v", out)
		}
		if tc.issue == "" {
			if len(out.Issues) != 0 || out.Successor != "left" {
				t.Fatalf("valid routes: %+v", out)
			}
		} else if len(out.Issues) != 1 || !strings.Contains(out.Issues[0], tc.issue) || out.Successor != "" {
			t.Fatalf("invalid route: %+v", out)
		}
		if len(rt.runner.Snapshots()) != 0 || rt.board().FlowNode("decision").Run != "" {
			t.Fatal("a read-only check started a run")
		}
	}
}
