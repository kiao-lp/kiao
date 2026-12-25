package memory

import (
	"context"

	"kiao/hybridflow-store/core/entities"
)

func (f *Store) ReadBoardContents(_ context.Context, handle string) (*entities.BoardContents, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	id := handle
	if f.boards[id] == nil {
		id = f.slugs[handle]
	}
	board, err := f.findBoardLocked(id)
	if err != nil {
		return nil, err
	}
	return &entities.BoardContents{Board: *board, Workflows: f.listWorkflowsLocked(id), FlowNodes: f.listFlowNodesLocked(id)}, nil
}

func (f *Store) CreateBoardWithContents(_ context.Context, board *entities.Board, groups []entities.Workflow, nodes []*entities.FlowNode, actor string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if err := f.validateNewFlowNodesLocked(nodes); err != nil {
		return err
	}
	seen := make(map[string]bool, len(groups))
	for _, g := range groups {
		if g.BoardID != board.ID || seen[g.ID] || f.workflows[g.ID] != nil {
			return entities.Invalidf("invalid workflow %s for new board", g.ID)
		}
		seen[g.ID] = true
	}
	if err := f.insertBoardLocked(board, actor); err != nil {
		return err
	}
	for i := range groups {
		f.insertWorkflowLocked(&groups[i], actor)
	}
	f.insertFlowNodesLocked(nodes, actor)
	return nil
}
