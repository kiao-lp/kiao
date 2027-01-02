package services

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"kiao/hybridflow-store/core/entities"
)

// CopyWorkflow includes every active member, even when a canvas filter hides it.
func (t *FlowNodes) CopyWorkflow(ctx context.Context, boardID, id string) (*entities.Workflow, []entities.FlowNode, error) {
	workflow, err := t.workflows.FindWorkflow(ctx, id)
	if err != nil {
		return nil, nil, err
	}
	if workflow.BoardID != boardID {
		return nil, nil, entities.NotFoundf("workflow %s on this board", id)
	}
	nodes, err := t.Board(ctx, boardID)
	if err != nil {
		return nil, nil, err
	}
	return workflow, slices.DeleteFunc(nodes, func(node entities.FlowNode) bool {
		return node.WorkflowID != id
	}), nil
}

// PasteWorkflow makes an independent group. Source flow node ids identify references within the
// clipboard, so a snapshot can also be pasted when its source board or store is unavailable.
func (t *FlowNodes) PasteWorkflow(ctx context.Context, boardID string, group entities.Workflow, source []NewFlowNodeRequest, at *entities.Spot, actor string) (entities.Workflow, []entities.FlowNode, error) {
	config := NewContextGroup{Description: group.Description, Folder: group.Folder, Files: group.Files, ValuesType: group.ValuesType}
	if group.Values != "" {
		if err := json.Unmarshal([]byte(group.Values), &config.Values); err != nil || config.Values == nil {
			return entities.Workflow{}, nil, entities.Invalidf("workflow values must be a JSON object")
		}
	}
	contextGroup, err := config.read()
	if err != nil {
		return entities.Workflow{}, nil, err
	}
	board, err := t.repo.FindBoard(ctx, boardID)
	if err != nil {
		return entities.Workflow{}, nil, err
	}
	source = activeRequests(source)
	nodes, err := t.preparePastedNodes(ctx, board, source, resetCardState)
	if err != nil {
		return entities.Workflow{}, nil, err
	}
	contextGroup.ValuesType, err = t.pastedSchemaType(ctx, contextGroup.ValuesType, pastedSchemaIDs(source, nodes))
	if err != nil {
		return entities.Workflow{}, nil, err
	}
	if len(nodes) > 0 {
		if err := t.placePastedWorkflow(ctx, boardID, nodes, at); err != nil {
			return entities.Workflow{}, nil, err
		}
	}
	now := t.clock.Now()
	workflow := entities.Workflow{
		ID: t.ids.NewID(), BoardID: boardID, Name: strings.TrimSpace(group.Name),
		ContextGroup: contextGroup,
		CreatedAt:    now, UpdatedAt: now, Revision: 1,
	}
	for i := range nodes {
		nodes[i].WorkflowID = workflow.ID
	}
	if err := t.workflows.CreateWorkflowWithFlowNodes(ctx, &workflow, flowNodePointers(nodes), actor); err != nil {
		return entities.Workflow{}, nil, err
	}
	return workflow, nodes, nil
}

// Old clipboards can include archives. Only a full board backup restores those.
func activeRequests(source []NewFlowNodeRequest) []NewFlowNodeRequest {
	return slices.DeleteFunc(slices.Clone(source), func(n NewFlowNodeRequest) bool { return n.Archived })
}

func pastedSchemaIDs(source []NewFlowNodeRequest, nodes []entities.FlowNode) map[string]string {
	ids := make(map[string]string)
	for i, node := range nodes {
		if node.IsSchemaValue() {
			ids[strings.TrimSpace(source[i].ID)] = node.ID
		}
	}
	return ids
}

func (t *FlowNodes) pastedSchemaType(ctx context.Context, id string, schemas map[string]string) (string, error) {
	id = strings.TrimSpace(id)
	if copied, ok := schemas[id]; ok {
		return copied, nil
	}
	err := checkGroupValuesType(ctx, t.repo, id)
	if errors.Is(err, entities.ErrNotFound) || errors.Is(err, entities.ErrInvalid) {
		// Portable copies may refer to a schema on a board the destination does not have.
		return "", nil
	}
	return id, err
}

type pasteState int

const (
	resetCardState pasteState = iota
	restoreCardState
)

func (t *FlowNodes) preparePastedNodes(ctx context.Context, board *entities.Board, source []NewFlowNodeRequest, state pasteState) ([]entities.FlowNode, error) {
	minted, err := t.pastedFlowNodeIDs(source)
	if err != nil {
		return nil, err
	}
	requests := make([]NewFlowNodeRequest, 0, len(source))
	for _, original := range source {
		node := pastedFlowNode(original, minted, state)
		if state == restoreCardState {
			node.InputType, err = t.pastedSchemaType(ctx, original.InputType, minted)
			if err != nil {
				return nil, err
			}
			node.OutputType, err = t.pastedSchemaType(ctx, original.OutputType, minted)
			if err != nil {
				return nil, err
			}
		}
		if state == resetCardState {
			node.applyDefaults(board.AIDefaults)
		}
		node.Settings, err = t.pastedSettings(ctx, node.Settings)
		if err != nil {
			return nil, err
		}
		if node.Type == string(entities.FlowNodeKiaoReady) && original.Settings.Runner != "" && node.Settings.Runner == "" {
			// A missing destination runner must not turn a local startup into one on every machine.
			node.Enabled = false
		}
		requests = append(requests, node)
	}
	nodes, err := t.prepareFlowNodes(ctx, board.ID, requests)
	if err != nil {
		return nil, err
	}
	if err := entities.ValidateConnectionChanges(nil, nodes); err != nil {
		return nil, err
	}
	if state == restoreCardState {
		for i := range nodes {
			nodes[i].Output = source[i].SavedOutput
		}
	}
	return nodes, nil
}

func (t *FlowNodes) pastedFlowNodeIDs(source []NewFlowNodeRequest) (map[string]string, error) {
	oldIDs := make([]string, 0, len(source))
	newIDs := make([]string, 0, len(source))
	for _, node := range source {
		id := strings.TrimSpace(node.ID)
		if id == "" {
			return nil, entities.Invalidf("every workflow clipboard flow node needs a source id")
		}
		oldIDs = append(oldIDs, id)
		newIDs = append(newIDs, t.ids.NewID())
	}
	// Parallel gateways read predecessor outputs in board order, which is sorted by flow node ID.
	slices.Sort(oldIDs)
	slices.Sort(newIDs)
	minted := make(map[string]string, len(oldIDs))
	for i, id := range oldIDs {
		if _, seen := minted[id]; seen {
			return nil, entities.Invalidf("duplicate workflow clipboard flow node id %q", id)
		}
		minted[id] = newIDs[i]
	}
	return minted, nil
}

func pastedFlowNode(node NewFlowNodeRequest, minted map[string]string, state pasteState) NewFlowNodeRequest {
	remap := func(id string) string { return minted[strings.TrimSpace(id)] }
	node.Type = string(entities.ReadFlowNodeType(node.Type, node.Settings))
	node.ID = remap(node.ID)
	node.Next = remap(node.Next)
	if node.Call != nil {
		if target := remap(node.Call.StartID); target != "" {
			c := *node.Call
			c.StartID = target
			node.Call = &c
		}
	}
	// A copied limiter keeps its "No passes left" branch only when it keeps its "Passes left" branch.
	branches := node.Nexts
	node.Nexts = nil
	labels := node.BranchLabels
	if len(labels) > 0 {
		node.BranchLabels = make(map[string]string, len(labels))
	}
	for _, branch := range branches {
		if target := remap(branch); target != "" {
			node.Nexts = append(node.Nexts, target)
			if label, ok := labels[branch]; ok {
				node.BranchLabels[target] = label
			}
		} else if node.Type == string(entities.FlowNodeLimiter) {
			break
		}
	}
	routes := node.Routes
	node.Routes = nil
	for _, route := range routes {
		if target := remap(route.FlowNode); target != "" {
			node.Routes = append(node.Routes, entities.Route{Condition: route.Condition, FlowNode: target})
		}
	}
	if strings.TrimSpace(node.ValueType) != entities.ValueTypeJSONSchema {
		node.ValueType = remap(node.ValueType)
	}
	node.Criteria = slices.Clone(node.Criteria)
	for i := range node.Criteria {
		node.Criteria[i].ID = ""
	}
	node.Workflow, node.ConversationID, node.SecondaryConversationIDs = "", "", nil
	if state == restoreCardState {
		if entities.ReadFlowNodeStatus(node.Status).Held() {
			node.Status = string(entities.StatusInterrupted)
		}
		return node
	}
	node.InputType, node.OutputType = remap(node.InputType), remap(node.OutputType)
	node.RemainingPasses = nil
	switch entities.ReadFlowNodeStatus(node.Status) {
	case entities.StatusDraft, entities.StatusBlocked:
	default:
		node.Status = string(entities.StatusReady)
	}
	return node
}

func (t *FlowNodes) pastedSettings(ctx context.Context, settings entities.TaskSettings) (entities.TaskSettings, error) {
	if err := t.agentOf(ctx, settings); err != nil {
		if !errors.Is(err, entities.ErrNotFound) {
			return settings, err
		}
		settings.Agent, settings.Harness, settings.ProfileID, settings.Model = "", "", "", ""
	}
	if settings.Runner != "" {
		if _, err := t.runners.FindRunner(ctx, settings.Runner); err != nil {
			if !errors.Is(err, entities.ErrNotFound) {
				return settings, err
			}
			settings.Runner = ""
		}
	}
	return settings, nil
}
