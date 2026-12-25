package boards

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"

	"kiao/worker/internal/core/http"
)

// TaskReference identifies the task a conversation was created for, even after a rename.
type TaskReference struct {
	Board      string `json:"board"`
	FlowNodeID string `json:"flowNodeId"`
}

func (t TaskReference) Instructions() string {
	return fmt.Sprintf("This conversation is linked to Hybridflow task %q on board %q.", t.FlowNodeID, t.Board)
}

func (s *HybridflowStore) ConversationTasks(ctx context.Context, id string) ([]TaskReference, error) {
	if !s.HasBoards() {
		return nil, nil
	}
	body, err := s.requestContext(ctx, http.MethodGet, "/task-conversations/"+url.PathEscape(id), "", nil)
	if err != nil {
		return nil, err
	}
	var refs []TaskReference
	err = json.Unmarshal(body, &refs)
	return refs, err
}

func (s *HybridflowStore) AddTaskConversation(ctx context.Context, task TaskReference, id, actor string) error {
	return s.addConversation(ctx, s.FlowNodePath(task.Board, task.FlowNodeID), id, actor)
}

func (s *HybridflowStore) AddBoardConversation(ctx context.Context, board, id, actor string) error {
	return s.addConversation(ctx, s.BoardPath(board), id, actor)
}

func (s *HybridflowStore) addConversation(ctx context.Context, path, id, actor string) error {
	_, err := s.requestContext(ctx, http.MethodPatch, path, actor,
		map[string]any{"conversation": map[string]string{"id": id, "action": "add"}})
	return err
}

func (s *HybridflowStore) LinkConversationFork(ctx context.Context, task TaskReference, sourceID, forkID, containerProfile string, primary bool, actor string) error {
	edit := map[string]any{"action": "fork", "id": forkID, "sourceId": sourceID, "primary": primary, "containerProfile": containerProfile}
	_, err := s.requestContext(ctx, http.MethodPatch, s.FlowNodePath(task.Board, task.FlowNodeID), actor, map[string]any{"conversation": edit})
	return err
}

func (s *HybridflowStore) CreateFlowNode(ctx context.Context, board string, node FlowNode, actor string) error {
	_, err := s.requestContext(ctx, http.MethodPost, s.BoardPath(board)+"/flow-nodes", actor,
		map[string][]FlowNode{"flowNodes": {node}})
	return err
}

// DeleteFlowNode also succeeds if the node has already gone or its creation never committed.
func (s *HybridflowStore) DeleteFlowNode(ctx context.Context, task TaskReference, actor string) error {
	_, err := s.requestContext(ctx, http.MethodDelete, s.BoardPath(task.Board)+"/flow-nodes", actor,
		map[string][]string{"flowNodes": {task.FlowNodeID}})
	var missing *httpkit.HTTPError
	if errors.As(err, &missing) && missing.Status == http.StatusNotFound {
		return nil
	}
	return err
}

func (s *HybridflowStore) UnlinkConversation(ctx context.Context, id, actor string) error {
	_, err := s.requestContext(ctx, http.MethodDelete, "/task-conversations/"+url.PathEscape(id), actor, nil)
	return err
}
