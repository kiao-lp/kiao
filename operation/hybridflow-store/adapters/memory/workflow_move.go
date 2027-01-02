package memory

import (
	"context"
	"maps"
	"slices"
	"time"

	"kiao/hybridflow-store/core/entities"
)

func (f *Store) MoveWorkflow(_ context.Context, id, sourceID, destinationID, actor string, place func([]entities.FlowNode, []entities.FlowNode) error) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	destination := f.boards[destinationID]
	if destination == nil {
		return entities.NotFoundf("the destination board")
	}
	if destination.Archived() {
		return entities.Invalidf("choose a board that is not archived")
	}
	workflow := f.workflows[id]
	if workflow == nil || (workflow.BoardID != sourceID && workflow.BoardID != destinationID) {
		return entities.NotFoundf("the workflow on the source board")
	}
	if workflow.BoardID == destinationID {
		return nil
	}

	members := slices.DeleteFunc(f.listFlowNodesLocked(sourceID), func(node entities.FlowNode) bool { return node.Archived || node.WorkflowID != id })
	occupied := f.listFlowNodesLocked(destinationID)
	if err := place(members, occupied); err != nil {
		return err
	}
	spots := make(map[string]*entities.Spot, len(members))
	for i := range members {
		members[i].BoardID = destinationID
		spots[members[i].ID] = members[i].Spot
	}
	if err := checkRoleIDs(occupied, members); err != nil {
		return err
	}

	now := time.Now()
	workflow.BoardID, workflow.UpdatedAt = destinationID, now
	workflow.Revision++
	f.recordWorkflow(entities.ChangeDeleted, sourceID, id, actor, 0)
	f.recordWorkflow(entities.ChangeUpdated, destinationID, id, actor, workflow.Revision)
	for _, node := range f.flowNodes {
		if node.BoardID != sourceID {
			continue
		}
		spot, moving := spots[node.ID]
		crosses := func(target string) bool {
			_, targetMoves := spots[target]
			return targetMoves != moving
		}
		changed := detachBoundaryLinks(node, crosses)
		if node.Archived && node.WorkflowID == id {
			node.WorkflowID = ""
			changed = true
		}
		if f.flowNodes[node.ValueType] != nil && crosses(node.ValueType) {
			node.ValueType = ""
			changed = true
		}
		if moving {
			node.BoardID, node.Spot = destinationID, spot
			f.record(entities.ScopeFlowNode, entities.ChangeDeleted, sourceID, node.ID, actor, 0)
		}
		if moving || changed {
			node.UpdatedAt = now
			node.Revision++
			f.record(entities.ScopeFlowNode, entities.ChangeUpdated, node.BoardID, node.ID, actor, node.Revision)
		}
	}
	return nil
}

func detachBoundaryLinks(node *entities.FlowNode, crosses func(string) bool) bool {
	changed := node.Next != "" && crosses(node.Next)
	if changed {
		node.Next = ""
	}
	if first := slices.IndexFunc(node.Nexts, crosses); first >= 0 {
		if node.Type == entities.FlowNodeLimiter {
			node.Nexts = node.Nexts[:first]
		} else {
			node.Nexts = slices.DeleteFunc(node.Nexts, crosses)
		}
		changed = true
	}
	if changed {
		removed := func(target string) bool { return target != node.Next && !slices.Contains(node.Nexts, target) }
		maps.DeleteFunc(node.BranchLabels, func(target, _ string) bool { return removed(target) })
		node.Routes = slices.DeleteFunc(node.Routes, func(route entities.Route) bool { return removed(route.FlowNode) })
	}
	return changed
}
