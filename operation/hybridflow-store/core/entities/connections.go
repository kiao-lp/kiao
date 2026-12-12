package entities

import (
	"slices"
	"strconv"
	"strings"
)

type Route struct {
	Condition string `json:"condition"`
	FlowNode  string `json:"flowNode"`
}

func (n FlowNode) ValidateRoutes() error {
	if len(n.Routes) > 0 && n.Type != FlowNodeExclusiveGateway && n.Type != FlowNodeSystemScript {
		return Invalidf("only exclusive gateways and system scripts can have routes")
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
			return Invalidf("system script %q can have only one successor. Use a gateway to split branches.", n.Title)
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
