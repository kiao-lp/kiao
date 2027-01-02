package services

import (
	"context"

	"kiao/hybridflow-store/core/entities"
)

func (t *FlowNodes) checkConnections(ctx context.Context, boardID string, changes []entities.FlowNode) error {
	held, err := t.repo.ListFlowNodes(ctx, boardID)
	if err != nil {
		return err
	}
	return entities.ValidateConnectionChanges(held, changes)
}

// New cards cannot replace a held ID, and active role IDs are unique across a board.
func (t *FlowNodes) checkNewCards(ctx context.Context, boardID string, changes []entities.FlowNode) error {
	held, err := t.repo.ListFlowNodes(ctx, boardID)
	if err != nil {
		return err
	}
	ids, roles, archived := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for _, n := range held {
		ids[n.ID], archived[n.ID] = true, n.Archived
		if !n.Archived && n.RoleID != "" {
			roles[n.RoleID] = true
		}
	}
	for _, n := range changes {
		if ids[n.ID] {
			return entities.Conflictf("card id %s already exists", n.ID)
		}
		ids[n.ID] = true
		for _, next := range n.Successors() {
			if archived[next] {
				return entities.Invalidf("restore the successor before linking it")
			}
		}
		if !n.Archived && n.RoleID != "" {
			if roles[n.RoleID] {
				return entities.Conflictf("role id %q already exists on this board", n.RoleID)
			}
			roles[n.RoleID] = true
		}
	}
	return entities.ValidateConnectionChanges(held, changes)
}
