package httpapi

import (
	"net/http"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
	"kiao/hybridflow-store/lib/httpx"
)

func nodeRequests(nodes []NewFlowNodeDto) []services.NewFlowNodeRequest {
	source := make([]services.NewFlowNodeRequest, 0, len(nodes))
	for _, n := range nodes {
		source = append(source, flowNodeRequest(n))
	}
	return source
}

func cardInstances(nodes []entities.FlowNode) []FlowNodeDto {
	out := make([]FlowNodeDto, 0, len(nodes))
	for _, n := range nodes {
		out = append(out, flowNodeDto(n))
	}
	return out
}

func (a *API) pasteCards(w http.ResponseWriter, r *http.Request) {
	req, err := decode[struct {
		FlowNodes clipboardNodes[NewFlowNodeDto] `json:"flowNodes"`
		Workflow  string                         `json:"workflow,omitempty"`
		Spot      *SpotDto                       `json:"spot,omitempty"`
	}](r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	board, err := a.boards.Find(r.Context(), r.PathValue("handle"))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	nodes, err := a.flowNodes.PasteCards(r.Context(), board.ID, req.Workflow, nodeRequests(req.FlowNodes), spotOf(req.Spot), actorOf(r))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, map[string]any{"flowNodes": cardInstances(nodes)})
}

func (a *API) pasteBoard(w http.ResponseWriter, r *http.Request) {
	req, err := decode[struct {
		Board     NewBoardRequestDto      `json:"board"`
		Workflows []NewWorkflowRequestDto `json:"workflows"`
		FlowNodes []NewFlowNodeDto        `json:"flowNodes"`
	}](r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	b := req.Board
	boardRequest := services.NewBoardRequest{
		Name: b.Name, FolderID: b.FolderID, LinkStyle: b.LinkStyle, AIDefaults: b.AIDefaults,
		ShowStatuses: b.ShowStatuses, ShowAgents: b.ShowAgents, ShowSchemaLinks: b.ShowSchemaLinks, NewContextGroup: b.group(b.BoardFolder),
	}
	groups := make([]services.NewWorkflowRequest, 0, len(req.Workflows))
	for _, w := range req.Workflows {
		group := w.group(w.WorkflowFolder)
		groups = append(groups, services.NewWorkflowRequest{ID: w.ID, Name: w.Name, NewContextGroup: group})
	}
	board, workflows, nodes, err := a.flowNodes.PasteBoard(r.Context(), a.boards, boardRequest, groups, nodeRequests(req.FlowNodes), actorOf(r))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, map[string]any{"board": boardDto(*board), "workflows": workflowDtos(workflows), "flowNodes": cardInstances(nodes)})
}

func workflowDtos(workflows []entities.Workflow) []WorkflowDto {
	out := make([]WorkflowDto, 0, len(workflows))
	for _, g := range workflows {
		out = append(out, workflowDto(g))
	}
	return out
}
