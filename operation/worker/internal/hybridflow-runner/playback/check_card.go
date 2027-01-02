package playback

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	"cel.dev/cel-go/cel"
	httpkit "kiao/worker/internal/core/http"
	"kiao/worker/internal/hybridflow-runner/boards"
)

type CardCheckRequest struct {
	Output         json.RawMessage `json:"output,omitempty"`
	Input          json.RawMessage `json:"input,omitempty"`
	Text           []string        `json:"text,omitempty"`
	EvaluateRoutes bool            `json:"evaluateRoutes,omitempty"`
}

type CardCheck struct {
	Type        string   `json:"type"`
	Status      string   `json:"status"`
	Revision    int64    `json:"revision"`
	Archived    bool     `json:"archived,omitempty"`
	InputType   string   `json:"inputType,omitempty"`
	OutputType  string   `json:"outputType,omitempty"`
	Issues      []string `json:"issues"`
	PlayRefusal string   `json:"playRefusal,omitempty"`
	Rendered    []string `json:"rendered,omitempty"`
	Successor   string   `json:"successor,omitempty"`
}

// CheckCard uses playback's board reader and expression environment. It takes no claim.
func (r *ChainRunner) CheckCard(ctx context.Context, handle, id string, req CardCheckRequest) (*CardCheck, error) {
	board, err := r.read(handle)
	if err != nil {
		return nil, err
	}
	node := board.FlowNode(id)
	if node == nil {
		return nil, &httpkit.HTTPError{Status: http.StatusNotFound, Msg: "no such flow node on this board: " + id}
	}
	out := &CardCheck{Type: node.Type, Status: node.Status, Revision: node.Revision, Archived: node.Archived,
		InputType: node.InputType, OutputType: node.OutputType, Issues: []string{}}
	if out.Status == "" {
		out.Status = boards.FlowNodeStatusReady
	}
	if err := r.Playable(board, *node, false); err != nil {
		out.PlayRefusal = err.Error()
	}
	contract, err := r.outputContract(*node, board)
	if err != nil {
		out.Issues = append(out.Issues, err.Error())
	} else if contract != nil && req.Output != nil {
		if err := contract.Validate(req.Output); err != nil {
			out.Issues = append(out.Issues, err.Error())
		}
	}
	values := board.NodeContext(node)
	if req.Input != nil {
		values.Input = req.Input
	}
	for i, s := range req.Text {
		result, err := values.Render(s)
		if err != nil {
			out.Issues = append(out.Issues, fmt.Sprintf("text %d: %v", i+1, err))
		}
		out.Rendered = append(out.Rendered, result)
	}
	if node.Type == boards.FlowNodeTypeExclusiveGateway {
		env, err := routeEnvironment(values.ReferenceResolver())
		if err != nil {
			return nil, err
		}
		if len(node.Routes) == 0 && len(node.OnSuccess.FlowNodes) != 1 {
			out.Issues = append(out.Issues, "An exclusive join needs one successor; a split needs ordered routes.")
		}
		for i, route := range node.Routes {
			ast, issues := env.Compile(expandRouteReferences(route.Condition))
			if err := issues.Err(); err != nil {
				out.Issues = append(out.Issues, fmt.Sprintf("route %d: %v", i+1, err))
			} else if t := ast.OutputType(); t != cel.BoolType && t != cel.DynType {
				out.Issues = append(out.Issues, fmt.Sprintf("route %d returns %s; expected a boolean", i+1, t))
			}
		}
		if req.EvaluateRoutes && len(out.Issues) == 0 {
			out.Successor, err = selectRoute(ctx, values, *node)
			if err != nil {
				out.Issues = append(out.Issues, err.Error())
			}
		}
	} else if req.EvaluateRoutes {
		out.Issues = append(out.Issues, "evaluateRoutes requires an exclusive gateway")
	}
	return out, nil
}
