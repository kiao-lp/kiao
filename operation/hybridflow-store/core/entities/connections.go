package entities

import (
	"maps"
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

// LiveFlowNodes projects a stored snapshot onto the board. Keep the stored
// lists, routes and labels intact so restoration can revalidate the original links.
func LiveFlowNodes(nodes []FlowNode) []FlowNode {
	archived := make(map[string]bool)
	for i := range nodes {
		if nodes[i].Archived {
			archived[nodes[i].ID] = true
		}
	}
	if len(archived) == 0 {
		return nodes
	}
	live := make([]FlowNode, 0, len(nodes)-len(archived))
	for _, n := range nodes {
		if !n.Archived {
			live = append(live, n.WithoutTargets(archived))
		}
	}
	return live
}

func (n FlowNode) WithoutTargets(excluded map[string]bool) FlowNode {
	if excluded[n.Next] {
		n.Next = ""
	}
	// A limiter's optional exit cannot take the place of its required first branch.
	if n.Type == FlowNodeLimiter && len(n.Nexts) != 0 && excluded[n.Nexts[0]] {
		n.Nexts, n.BranchLabels = nil, nil
	} else if slices.ContainsFunc(n.Nexts, func(id string) bool { return excluded[id] }) {
		n.Nexts = slices.DeleteFunc(slices.Clone(n.Nexts), func(id string) bool { return excluded[id] })
		n.Routes = slices.DeleteFunc(slices.Clone(n.Routes), func(r Route) bool { return excluded[r.FlowNode] })
		n.BranchLabels = maps.Clone(n.BranchLabels)
		maps.DeleteFunc(n.BranchLabels, func(id, _ string) bool { return excluded[id] })
	}
	return n
}

// ValidateConnectionChanges checks added links, restorations and type changes.
// An unrelated invalid legacy chain need not be repaired to edit the board.
func ValidateConnectionChanges(held []FlowNode, changes []FlowNode) error {
	before, after := map[string]FlowNode{}, map[string]FlowNode{}
	wasArchived, archived := map[string]bool{}, map[string]bool{}
	for _, n := range held {
		before[n.ID], after[n.ID] = n, n
		wasArchived[n.ID], archived[n.ID] = n.Archived, n.Archived
	}
	checkIncoming, checkOutgoing := map[string]bool{}, map[string]bool{}
	for _, n := range changes {
		after[n.ID], archived[n.ID] = n, n.Archived
		previous, existed := before[n.ID]
		checkIncoming[n.ID] = !existed || previous.Archived || previous.Type != n.Type
		checkOutgoing[n.ID] = true
	}
	// Stored references must still resolve inside the same board, including in backups.
	for _, n := range changes {
		previous := before[n.ID].Successors()
		for _, next := range n.Successors() {
			if slices.Contains(previous, next) {
				continue
			}
			target, ok := after[next]
			if !ok {
				return NotFoundf("successor %s", next)
			}
			if next == n.ID || target.BoardID != n.BoardID {
				return Invalidf("flow node %q cannot be chained to %q", n.Title, target.Title)
			}
		}
	}
	incoming, outgoing := map[string]int{}, map[string]int{}
	for _, n := range after {
		if n.Archived {
			continue
		}
		previous := before[n.ID]
		old := previous.WithoutTargets(wasArchived).Successors()
		nexts := n.WithoutTargets(archived).Successors()
		outgoing[n.ID] = len(nexts)
		for _, next := range nexts {
			incoming[next]++
			if previous.Archived || !slices.Contains(old, next) {
				checkIncoming[next], checkOutgoing[n.ID] = true, true
			}
		}
	}
	for id, check := range checkIncoming {
		n := after[id]
		if !check || n.Archived {
			continue
		}
		if !n.Type.AcceptsPredecessor() && incoming[id] > 0 {
			return Invalidf("flow node %q cannot have a predecessor", n.Title)
		}
		if !n.Type.Joins() && incoming[id] > 1 {
			return Invalidf("flow node %q can have only one predecessor; use a gateway to join branches", n.Title)
		}
	}
	for id := range checkOutgoing {
		n := after[id]
		count := outgoing[id]
		if n.Type == FlowNodeSystemScript && count > 1 {
			return Invalidf("script %q can have only one successor. Use a gateway to split branches.", n.Title)
		}
		if n.Type == FlowNodeLimiter && count > 2 {
			return Invalidf("limiter %q can have only two successors", n.Title)
		}
		if (!n.Type.Chains() && count > 0) || (!n.Type.UsesSuccessorList() && count > 1) {
			return Invalidf("flow node %q has successors its type does not allow", n.Title)
		}
	}
	return nil
}
