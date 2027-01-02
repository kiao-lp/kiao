package memory

import (
	"context"
	"time"

	"kiao/hybridflow-store/core/entities"
)

func (f *Store) PlaceCards(_ context.Context, boardID string, moves []entities.CardPlacement, actor string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, m := range moves {
		n := f.flowNodes[m.ID]
		if n == nil || n.Archived || n.BoardID != boardID || n.Revision != m.Revision {
			return entities.Conflictf("card %s is missing from this board or has changed since revision %d", m.ID, m.Revision)
		}
	}
	for _, m := range moves {
		n := f.flowNodes[m.ID]
		n.Spot = &m.Spot
		if m.Size != nil {
			s := *m.Size
			n.Size = &s
		}
		n.Revision++
		n.UpdatedAt = time.Now()
		f.record(entities.ScopeFlowNode, entities.ChangeUpdated, boardID, n.ID, actor, n.Revision)
	}
	return nil
}
