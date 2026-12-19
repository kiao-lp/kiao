package boards

import "fmt"

// connectionShapeError counts both successor fields regardless of target availability.
func connectionShapeError(kind string, success FlowNodeSuccess) string {
	count := len(success.FlowNodes)
	if success.FlowNode != "" {
		count++
	}
	if (kind == flowNodeTypeShutdown || isDisplay(kind)) && count > 0 {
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
	live := map[string]FlowNode{}
	incoming, outgoing := map[string][]string{}, map[string][]string{}
	for _, node := range b.FlowNodes {
		if !node.Archived {
			live[node.ID] = node
		}
	}
	// Use normalized successors between live nodes to find the component.
	for _, node := range b.FlowNodes {
		if node.Archived {
			continue
		}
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
		if (node.Type == FlowNodeTypeStart || isDisplay(node.Type)) && len(previous) > 0 {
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
