package services

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"kiao/hybridflow-store/core/entities"
)

// PasteCards places an independent selection in one write. AI and Human card copies start in draft.
func (t *FlowNodes) PasteCards(ctx context.Context, boardID, workflow string, source []NewFlowNodeRequest, spot *entities.Spot, actor string) ([]entities.FlowNode, error) {
	source = activeRequests(source)
	if len(source) == 0 {
		return nil, entities.Invalidf("select at least one card")
	}
	if err := CheckWorkflow(ctx, t.workflows, boardID, workflow); err != nil {
		return nil, err
	}
	board, err := t.repo.FindBoard(ctx, boardID)
	if err != nil {
		return nil, err
	}
	nodes, err := t.preparePastedNodes(ctx, board, source, resetCardState)
	if err != nil {
		return nil, err
	}
	for i := range nodes {
		nodes[i].WorkflowID = workflow
		if nodes[i].Type.IsTask() {
			nodes[i].Status = entities.StatusDraft
		}
	}
	if err := t.placePastedWorkflow(ctx, boardID, nodes, spot); err != nil {
		return nil, err
	}
	if err := t.repo.CreateFlowNodes(ctx, flowNodePointers(nodes), actor); err != nil {
		return nil, err
	}
	return nodes, nil
}

// PasteBoard remaps the whole graph together so links can cross workflow boundaries.
// The board, its context groups and its nodes become visible in one transaction.
func (t *FlowNodes) PasteBoard(ctx context.Context, boards *Boards, req NewBoardRequest, groups []NewWorkflowRequest, source []NewFlowNodeRequest, actor string) (*entities.Board, []entities.Workflow, []entities.FlowNode, error) {
	return t.pasteBoard(ctx, boards, req, groups, activeRequests(source), resetCardState, actor)
}

// PasteBoardClipboard restores saved card state. An explicit destination name must be free.
func (t *FlowNodes) PasteBoardClipboard(ctx context.Context, boards *Boards, req NewBoardRequest, groups []NewWorkflowRequest, source []NewFlowNodeRequest, name *string, actor string) (*entities.Board, error) {
	original := req.Name
	if name != nil {
		req.Name = *name
	}
	for copyNumber := 1; ; copyNumber++ {
		board, _, _, err := t.pasteBoard(ctx, boards, req, groups, source, restoreCardState, actor)
		if name != nil || !errors.Is(err, entities.ErrNameTaken) {
			return board, err
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		req.Name = original + " (copy)"
		if copyNumber > 1 {
			req.Name = fmt.Sprintf("%s (copy %d)", original, copyNumber)
		}
	}
}

func (t *FlowNodes) pasteBoard(ctx context.Context, boards *Boards, req NewBoardRequest, groups []NewWorkflowRequest, source []NewFlowNodeRequest, state pasteState, actor string) (*entities.Board, []entities.Workflow, []entities.FlowNode, error) {
	var workflows []entities.Workflow
	var nodes []entities.FlowNode
	board, err := boards.create(req, func(board *entities.Board) error {
		memberships := map[string]string{"": ""}
		workflows = make([]entities.Workflow, 0, len(groups))
		for _, g := range groups {
			if _, exists := memberships[g.ID]; exists {
				return entities.Invalidf("each copied workflow needs a distinct source id: %q", g.ID)
			}
			group, err := g.NewContextGroup.read()
			if err != nil {
				return err
			}
			id := t.ids.NewID()
			memberships[g.ID] = id
			workflows = append(workflows, entities.Workflow{ID: id, BoardID: board.ID, Name: strings.TrimSpace(g.Name), ContextGroup: group, Revision: 1, CreatedAt: board.CreatedAt, UpdatedAt: board.CreatedAt})
		}
		var err error
		if err := checkAgentSelection(ctx, t.agents, board.AIDefaults.AgentSelection); err != nil {
			if !errors.Is(err, entities.ErrNotFound) || state != restoreCardState {
				return err
			}
			board.AIDefaults.AgentSelection = entities.AgentSelection{}
			board.AIDefaults.Effort = ""
		}
		nodes, err = t.preparePastedNodes(ctx, board, source, state)
		if err != nil {
			return err
		}
		schemas := pastedSchemaIDs(source, nodes)
		board.ValuesType, err = t.pastedSchemaType(ctx, board.ValuesType, schemas)
		if err != nil {
			return err
		}
		for i := range workflows {
			workflows[i].ValuesType, err = t.pastedSchemaType(ctx, workflows[i].ValuesType, schemas)
			if err != nil {
				return err
			}
		}
		for i, n := range source {
			group, ok := memberships[n.Workflow]
			if !ok {
				return entities.Invalidf("card %q names missing workflow %q", n.ID, n.Workflow)
			}
			nodes[i].WorkflowID = group
		}
		return t.repo.CreateBoardWithContents(ctx, board, workflows, flowNodePointers(nodes), actor)
	})
	return board, workflows, nodes, err
}
