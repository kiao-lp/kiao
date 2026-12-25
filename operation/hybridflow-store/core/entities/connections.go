package entities

import (
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

type Route struct {
	Condition string `json:"condition"`
	FlowNode  string `json:"flowNode"`
}

// A label describes the link even if several conditions lead to it.
func (n FlowNode) ReadBranchLabels(labels map[string]string) (map[string]string, error) {
	if labels == nil {
		return nil, nil
	}
	if len(labels) > 0 && n.Type != FlowNodeExclusiveGateway && n.Type != FlowNodeLimiter {
		return nil, Invalidf("only exclusive gateways and limiters can have branch labels")
	}
	out := make(map[string]string, len(labels))
	for id, text := range labels {
		if !slices.Contains(n.Nexts, id) {
			return nil, Invalidf("choose a linked successor for each branch label")
		}
		text = strings.TrimSpace(text)
		if strings.ContainsAny(text, "\r\n") || utf8.RuneCountInString(text) > 32 {
			return nil, Invalidf("keep each branch label on one line with at most 32 characters")
		}
		if text != "" {
			out[id] = text
		}
	}
	return out, nil
}

func (n FlowNode) ValidateRoutes() error {
	if len(n.Routes) > 0 && n.Type != FlowNodeExclusiveGateway && n.Type != FlowNodeSystemScript {
		return Invalidf("only exclusive gateways and scripts can have routes")
	}
	var exitCodes [256]bool
	for i, route := range n.Routes {
		if !slices.Contains(n.Nexts, route.FlowNode) {
			return Invalidf("route %d must name a linked successor", i+1)
		}
		if n.Type == FlowNodeSystemScript {
			code, err := strconv.Atoi(strings.TrimSpace(route.Condition))
			if err != nil || code < 0 || code >= len(exitCodes) {
				return Invalidf("route %d needs an exit code between 0 and 255", i+1)
			}
			if exitCodes[code] {
				return Invalidf("exit code %d can have only one route", code)
			}
			exitCodes[code] = true
		}
	}
	return nil
}

// Successors returns the stored connections, independently of the flow node's type.
func (n FlowNode) Successors() []string {
	ids := append([]string{}, n.Nexts...)
	if n.Next != "" {
		ids = append(ids, n.Next)
	}
	return ids
}

// ValidateConnectionChanges checks added links and type changes. Existing invalid
// links may be removed without requiring an unrelated legacy chain to be repaired.
func ValidateConnectionChanges(held []FlowNode, changes []FlowNode) error {
	before, after := map[string]FlowNode{}, map[string]FlowNode{}
	for _, n := range held {
		before[n.ID], after[n.ID] = n, n
	}
	for _, n := range changes {
		after[n.ID] = n
	}
	incoming := map[string]int{}
	for _, n := range after {
		for _, next := range n.Successors() {
			incoming[next]++
		}
	}
	for _, n := range changes {
		previous, existed := before[n.ID]
		if (!existed || previous.Type != n.Type) && !n.Type.AcceptsPredecessor() && incoming[n.ID] > 0 {
			return Invalidf("flow node %q cannot have a predecessor", n.Title)
		}
		if (!existed || previous.Type != n.Type) && !n.Type.Joins() && incoming[n.ID] > 1 {
			return Invalidf("flow node %q can have only one predecessor; use a gateway to join branches", n.Title)
		}
		nexts := n.Successors()
		if n.Type == FlowNodeSystemScript && len(nexts) > 1 {
			return Invalidf("script %q can have only one successor. Use a gateway to split branches.", n.Title)
		}
		if n.Type == FlowNodeLimiter && len(nexts) > 2 {
			return Invalidf("limiter %q can have only two successors", n.Title)
		}
		if (!n.Type.Chains() && len(nexts) > 0) || (!n.Type.UsesSuccessorList() && len(nexts) > 1) {
			return Invalidf("flow node %q has successors its type does not allow", n.Title)
		}
		old := map[string]bool{}
		for _, next := range previous.Successors() {
			old[next] = true
		}
		for _, next := range nexts {
			if old[next] {
				continue
			}
			target, ok := after[next]
			if !ok {
				return NotFoundf("successor %s", next)
			}
			if next == n.ID || target.BoardID != n.BoardID {
				return Invalidf("flow node %q cannot be chained to %q", n.Title, target.Title)
			}
			if !target.Type.AcceptsPredecessor() {
				return Invalidf("flow node %q cannot have a predecessor", target.Title)
			}
			if !target.Type.Joins() && incoming[next] > 1 {
				return Invalidf("flow node %q can have only one predecessor; use a gateway to join branches", target.Title)
			}
		}
	}
	return nil
}
