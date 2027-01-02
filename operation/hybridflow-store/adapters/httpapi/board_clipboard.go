package httpapi

import (
	"bytes"
	"encoding/json"
	"net/http"
	"slices"
	"strings"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/services"
	"kiao/hybridflow-store/lib/httpx"
)

// Board downloads and the system clipboard share the version 2 board archive.
type BoardClipDto struct {
	AIDefaults entities.AIDefaults `json:"aiDefaults,omitzero"`
	Kind       string              `json:"kind"`
	Version    int                 `json:"version"`
	Name       string              `json:"name"`
	GroupFieldsDto
	BoardFolder     string                           `json:"boardFolder,omitempty"`
	FolderID        string                           `json:"folderId,omitempty"`
	Archived        bool                             `json:"archived,omitempty"`
	Status          entities.FlowNodeStatus          `json:"status,omitempty"`
	LinkStyle       entities.BoardLinkStyle          `json:"linkStyle,omitempty"`
	ShowStatuses    *bool                            `json:"showStatuses,omitempty"`
	ShowAgents      *bool                            `json:"showAgents,omitempty"`
	ShowSchemaLinks *bool                            `json:"showSchemaLinks,omitempty"`
	Workflows       []BoardClipWorkflowDto           `json:"workflows"`
	FlowNodes       clipboardNodes[BoardClipNodeDto] `json:"flowNodes"`
}

type BoardClipWorkflowDto struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	GroupFieldsDto
	WorkflowFolder string `json:"workflowFolder,omitempty"`
}

type BoardClipNodeDto struct {
	NewFlowNodeDto
	Output json.RawMessage `json:"output,omitempty"`
}

func (a *API) copyBoard(w http.ResponseWriter, r *http.Request) {
	contents, err := a.boards.Snapshot(r.Context(), r.PathValue("handle"))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	b := contents.Board
	clip := BoardClipDto{
		Kind: "kiao-board", Version: 2, Name: b.Name, GroupFieldsDto: groupFields(b.ContextGroup),
		AIDefaults: b.AIDefaults, BoardFolder: b.Folder, FolderID: b.FolderID, Archived: b.Archived(),
		Workflows: make([]BoardClipWorkflowDto, 0, len(contents.Workflows)),
		FlowNodes: make([]BoardClipNodeDto, 0, len(contents.FlowNodes)),
	}
	if b.Status != entities.FlowNodeStatusDefault {
		clip.Status = b.Status
	}
	if b.LinkStyle != entities.LinkCurves {
		clip.LinkStyle = b.LinkStyle
	}
	if !b.ShowStatuses {
		clip.ShowStatuses = new(false)
	}
	if !b.ShowAgents {
		clip.ShowAgents = new(false)
	}
	if !b.ShowSchemaLinks {
		clip.ShowSchemaLinks = new(false)
	}
	for _, g := range contents.Workflows {
		clip.Workflows = append(clip.Workflows, BoardClipWorkflowDto{
			ID: g.ID, Name: g.Name, GroupFieldsDto: groupFields(g.ContextGroup), WorkflowFolder: g.Folder,
		})
	}
	for _, n := range contents.FlowNodes {
		dto := newFlowNodeDto(n)
		dto.Chat, dto.SecondaryChats = "", nil
		if !n.Type.HasTransition() && dto.OnSuccess != nil {
			dto.OnSuccess.Mode = ""
		}
		clip.FlowNodes = append(clip.FlowNodes, BoardClipNodeDto{NewFlowNodeDto: dto, Output: json.RawMessage(n.Output)})
	}
	httpx.WriteJSON(w, http.StatusOK, clip)
}

func (g GroupFieldsDto) creationFields(folder string) (services.NewContextGroup, error) {
	group := services.NewContextGroup{Description: g.Description, Folder: folder, Files: g.Files, ValuesType: g.ValuesType}
	if len(g.Values) != 0 {
		if err := json.Unmarshal(g.Values, &group.Values); err != nil || group.Values == nil {
			return group, entities.Invalidf("group values must be a JSON object")
		}
	}
	return group, nil
}

// Clients may pass the clipboard text verbatim to preserve JSON number precision.
func (clip *BoardClipDto) UnmarshalJSON(data []byte) error {
	if len(data) > 0 && data[0] == '"' {
		var text string
		if err := json.Unmarshal(data, &text); err != nil {
			return err
		}
		data = []byte(text)
	}
	if !json.Valid(data) {
		return entities.Invalidf("the clipboard must contain board JSON")
	}
	type archive BoardClipDto
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	return decoder.Decode((*archive)(clip))
}

type clipboardNodes[T any] []T

func (nodes *clipboardNodes[T]) UnmarshalJSON(data []byte) error {
	var entries []json.RawMessage
	if err := json.Unmarshal(data, &entries); err != nil {
		return err
	}
	if entries == nil {
		*nodes = nil
		return nil
	}
	kept := make([]T, 0, len(entries))
	for _, entry := range entries {
		var header struct {
			Type string `json:"type"`
		}
		if err := json.Unmarshal(entry, &header); err != nil {
			return err
		}
		if entities.IsRetiredFlowNodeType(header.Type) {
			continue
		}
		var node T
		decoder := json.NewDecoder(bytes.NewReader(entry))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&node); err != nil {
			return err
		}
		kept = append(kept, node)
	}
	*nodes = kept
	return nil
}

func (a *API) pasteBoardClipboard(w http.ResponseWriter, r *http.Request) {
	// A whole board can combine many individually valid writes. Allow the same
	// transfer size as a file upload through the worker.
	const maxBoardClipboardBytes = 100 << 20
	req, err := decodeBodyLimit[struct {
		Clipboard BoardClipDto `json:"clipboard"`
		Name      *string      `json:"name,omitempty"`
		FolderID  *string      `json:"folderId,omitempty"`
	}](r, maxBoardClipboardBytes)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	clip := req.Clipboard
	if clip.Kind != "kiao-board" || clip.Version != 2 || strings.TrimSpace(clip.Name) == "" || clip.Workflows == nil || clip.FlowNodes == nil {
		httpx.WriteError(w, r, entities.Invalidf("expected a kiao-board version 2 clipboard with name, workflows and flowNodes"))
		return
	}
	group, err := clip.creationFields(clip.BoardFolder)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	board := services.NewBoardRequest{
		Name: clip.Name, NewContextGroup: group, Archived: clip.Archived, Status: clip.Status, LinkStyle: clip.LinkStyle,
		ShowStatuses: clip.ShowStatuses, ShowAgents: clip.ShowAgents, ShowSchemaLinks: clip.ShowSchemaLinks, AIDefaults: clip.AIDefaults,
	}
	if req.FolderID != nil {
		board.FolderID = *req.FolderID
	} else if clip.FolderID != "" && a.boardFolders != nil {
		folders, err := a.boardFolders.List(r.Context())
		if err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		if slices.ContainsFunc(folders, func(f entities.Folder) bool { return f.ID == clip.FolderID }) {
			board.FolderID = clip.FolderID
		}
	}
	groups := make([]services.NewWorkflowRequest, 0, len(clip.Workflows))
	for _, g := range clip.Workflows {
		fields, err := g.creationFields(g.WorkflowFolder)
		if err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		groups = append(groups, services.NewWorkflowRequest{ID: g.ID, Name: g.Name, NewContextGroup: fields})
	}
	nodes := make([]services.NewFlowNodeRequest, 0, len(clip.FlowNodes))
	for _, n := range clip.FlowNodes {
		node := flowNodeRequest(n.NewFlowNodeDto)
		node.SavedOutput = string(n.Output)
		nodes = append(nodes, node)
	}
	made, err := a.flowNodes.PasteBoardClipboard(r.Context(), a.boards, board, groups, nodes, req.Name, actorOf(r))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, map[string]any{"board": boardDto(*made)})
}
