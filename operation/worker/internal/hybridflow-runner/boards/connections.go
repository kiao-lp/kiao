package boards

import (
	"fmt"
	"slices"
)

// Active returns the playable graph from a mixed snapshot (old store or local spool).
// A missing target remains distinguishable from a known archive during preflight.
func (b *BoardContent) Active() *BoardContent {
	if b == nil || !slices.ContainsFunc(b.FlowNodes, func(n FlowNode) bool { return n.Archived }) {
		return b
	}
	archived := make(map[string]bool)
	for _, n := range b.FlowNodes {
		if n.Archived {
			archived[n.ID] = true
		}
	}
	filter := func(kind string, s FlowNodeSuccess) FlowNodeSuccess {
		if archived[s.FlowNode] {
			s.FlowNode = ""
		}
		if kind == FlowNodeTypeLimiter && len(s.FlowNodes) != 0 && archived[s.FlowNodes[0]] {
			s.FlowNodes = nil
			return s
		}
		s.FlowNodes = slices.DeleteFunc(slices.Clone(s.FlowNodes), func(id string) bool { return archived[id] })
		return s
	}
	out := *b
	out.FlowNodes = make([]FlowNode, 0, len(b.FlowNodes)-len(archived))
	for _, node := range b.FlowNodes {
		if node.Archived {
			continue
		}
		node.OnSuccess = filter(node.Type, node.OnSuccess)
		if node.invalidSuccess != nil {
			stored := filter(node.Type, *node.invalidSuccess)
			node.invalidSuccess = nil
			if connectionShapeError(node.Type, stored) != "" {
				node.invalidSuccess = &stored
			}
		}
		node.Routes = slices.DeleteFunc(slices.Clone(node.Routes), func(r Route) bool { return archived[r.FlowNode] })
		out.FlowNodes = append(out.FlowNodes, node)
	}
	return &out
}

// connectionShapeError counts both successor fields before type normalization.
func connectionShapeError(kind string, success FlowNodeSuccess) string {
	count := len(success.FlowNodes)
	if success.FlowNode != "" {
		count++
	}
	if (isTerminalEvent(kind) || isDisplay(kind)) && count > 0 {
		return "cannot have a successor"
	}
	if (!usesSuccessorList(kind) || kind == FlowNodeTypeSystemScript) && count > 1 {
		return "can have only one successor; use a gateway to split branches"
	}
	if kind == FlowNodeTypeLimiter && count > 2 {
		return "can have only two successors"
	}
	return ""
}

// ConnectionError validates the live connected component before a run starts.
func (b *BoardContent) ConnectionError(root string) error {
	b = b.Active()
	live := map[string]FlowNode{}
	incoming, outgoing := map[string][]string{}, map[string][]string{}
	for _, node := range b.FlowNodes {
		live[node.ID] = node
	}
	// Use normalized successors between live nodes to find the component.
	for _, node := range b.FlowNodes {
		for _, next := range successorIDs(node) {
			if _, ok := live[next]; ok {
				outgoing[node.ID] = append(outgoing[node.ID], next)
				incoming[next] = append(incoming[next], node.ID)
			}
		}
	}
	seen := map[string]bool{}
	pending := []string{root}
	for len(pending) > 0 {
		id := pending[len(pending)-1]
		pending = pending[:len(pending)-1]
		if seen[id] {
			continue
		}
		seen[id] = true
		node, ok := live[id]
		if !ok {
			continue
		}
		name := node.Title
		if name == "" {
			name = node.ID
		}
		// Decoding preserves invalid stored links separately from the graph used for traversal.
		if node.invalidSuccess != nil {
			return fmt.Errorf("flow node %q %s", name, connectionShapeError(node.Type, *node.invalidSuccess))
		}
		if issue := connectionShapeError(node.Type, node.OnSuccess); issue != "" {
			return fmt.Errorf("flow node %q %s", name, issue)
		}
		previous := incoming[id]
		if (isStartEvent(node.Type) || isDisplay(node.Type)) && len(previous) > 0 {
			return fmt.Errorf("flow node %q cannot have a predecessor", name)
		}
		if !joins(node.Type) && len(previous) > 1 {
			return fmt.Errorf("flow node %q can have only one predecessor; use a gateway to join branches", name)
		}
		nextIDs := outgoing[id]
		for _, next := range nextIDs {
			if next == id {
				return fmt.Errorf("flow node %q cannot be chained to itself", name)
			}
		}
		pending = append(pending, nextIDs...)
		pending = append(pending, previous...)
	}
	return nil
}
