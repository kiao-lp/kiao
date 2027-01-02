package runnerhttp

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"kiao/worker/internal/core/errors"
	"kiao/worker/internal/core/http"
	"kiao/worker/internal/core/logging"
	"kiao/worker/internal/hybridflow-runner/boards"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	"kiao/worker/internal/hybridflow-runner/conversations"
)

func (s *Service) newConversationDefaults(req CreateConversationRequestDto) (runnerconfig.ResolvedFolder, string, error) {
	if (req.Task != nil && req.Board != "") || (req.LinkToBoard != "" && (req.Task != nil || req.Board != "")) {
		return runnerconfig.ResolvedFolder{}, "", faults.Invalid("choose only one conversation destination")
	}
	if (req.Task != nil || req.Board != "" || req.LinkToBoard != "") && !s.hybridflowStore.HasBoards() {
		return runnerconfig.ResolvedFolder{}, "", &httpkit.HTTPError{Status: http.StatusServiceUnavailable, Msg: "the board store is unavailable"}
	}
	if req.Task == nil {
		folder, err := s.cfg.ResolveFolder(req.Folder)
		return folder, "", err
	}
	if req.Task.Board == "" || req.Task.FlowNodeID == "" {
		return runnerconfig.ResolvedFolder{}, "", faults.Invalid("a task reference requires a board and flow node ID")
	}
	board, err := s.hybridflowStore.Board(req.Task.Board)
	if err != nil {
		return runnerconfig.ResolvedFolder{}, "", err
	}
	node := board.FlowNode(req.Task.FlowNodeID)
	if node == nil || (!node.IsAI() && !node.IsManualTask()) {
		return runnerconfig.ResolvedFolder{}, "", faults.Invalid("the referenced task does not exist on this board")
	}
	if node.ContainerProfile != "" && req.ContainerProfile != node.ContainerProfile {
		return runnerconfig.ResolvedFolder{}, "", faults.Invalid("choose this task's container execution profile")
	}
	folderPath, err := board.NodeContext(node).RenderField("task folder", node.Settings.Folder)
	if err != nil {
		return runnerconfig.ResolvedFolder{}, "", faults.Invalid(err.Error())
	}
	if folderPath == "" && boards.HasContextReference(node.Settings.Folder) {
		return runnerconfig.ResolvedFolder{}, "", faults.Invalid("the task folder reference resolved to an empty path")
	}
	folder, err := s.cfg.ResolveFolder(folderPath)
	return folder, board.DisplayTitle(node), err
}

// Keep a new linked conversation private until both stores have committed. A pending
// record on disk lets the worker roll back an interrupted creation after a restart.
func (s *Service) createConversation(ctx context.Context, meta conversations.ConversationMeta) (conversations.ConversationMeta, error) {
	if meta.Task == nil && meta.Board == "" {
		return s.conversations.Create(meta)
	}
	s.taskLinksMu.Lock()
	defer s.taskLinksMu.Unlock()

	meta.TaskLinkPending = true
	created, err := s.conversations.Create(meta)
	if err != nil {
		return created, err
	}
	err = s.writeConversationLink(ctx, created)
	if err == nil {
		var committed conversations.ConversationMeta
		committed, err = s.commitTaskLink(created.ID)
		if err == nil {
			return committed, nil
		}
	} else {
		var refused *httpkit.HTTPError
		if errors.As(err, &refused) && refused.Status >= 400 && refused.Status < 500 {
			return conversations.ConversationMeta{}, errors.Join(err, s.conversations.Delete(created.ID))
		}
	}
	return conversations.ConversationMeta{}, errors.Join(err, s.discardTaskCreation(context.WithoutCancel(ctx), created))
}

func (s *Service) commitTaskLink(id string) (conversations.ConversationMeta, error) {
	return s.conversations.Update(id, func(m *conversations.ConversationMeta) {
		m.TaskLinkPending = false
		m.TaskCreationPending = false
	})
}

func (s *Service) forkConversation(ctx context.Context, sourceID, owner string, req conversations.HarnessForkRequestDto, target conversations.ForkTarget) (conversations.ConversationMeta, error) {
	from := strings.TrimSpace(req.FromMessageID)
	if req.Task == nil {
		return s.conversations.Fork(sourceID, owner, from, target)
	}
	if req.Task.Board == "" || req.Task.FlowNodeID == "" {
		return conversations.ConversationMeta{}, faults.Invalid("a task reference requires a board and flow node ID")
	}
	if !s.hybridflowStore.HasBoards() {
		return conversations.ConversationMeta{}, &httpkit.HTTPError{Status: http.StatusServiceUnavailable, Msg: "the board store is unavailable"}
	}

	s.taskLinksMu.Lock()
	defer s.taskLinksMu.Unlock()
	target.Task = &req.Task.TaskReference
	target.TaskLinkPending = true
	fork, err := s.conversations.Fork(sourceID, owner, from, target)
	if err != nil {
		return fork, err
	}
	ctx = context.WithoutCancel(ctx)
	err = s.hybridflowStore.LinkConversationFork(ctx, *target.Task, sourceID, fork.ID, fork.ContainerProfile, req.Task.Primary, owner)
	if err == nil {
		return s.commitTaskLink(fork.ID)
	}
	var refusal *httpkit.HTTPError
	if errors.As(err, &refusal) && refusal.Status >= 400 && refusal.Status < 500 {
		return conversations.ConversationMeta{}, errors.Join(err, s.conversations.Delete(fork.ID))
	}
	committed, recoveryErr := s.recoverTaskFork(ctx, fork)
	if committed.ID != "" && recoveryErr == nil {
		return committed, nil
	}
	return conversations.ConversationMeta{}, errors.Join(err, recoveryErr)
}

// A lost reply may follow a committed promotion. Keep a linked fork so recovery
// preserves the task's choice of primary conversation.
func (s *Service) recoverTaskFork(ctx context.Context, fork conversations.ConversationMeta) (conversations.ConversationMeta, error) {
	refs, err := s.hybridflowStore.ConversationTasks(ctx, fork.ID)
	if err != nil {
		return conversations.ConversationMeta{}, err
	}
	if len(refs) == 0 {
		return conversations.ConversationMeta{}, s.conversations.Delete(fork.ID)
	}
	return s.commitTaskLink(fork.ID)
}

func (s *Service) writeConversationLink(ctx context.Context, meta conversations.ConversationMeta) error {
	if meta.Board != "" {
		return s.hybridflowStore.AddBoardConversation(ctx, meta.Board, meta.ID, meta.Owner)
	}
	if !meta.TaskCreationPending {
		return s.hybridflowStore.AddTaskConversation(ctx, *meta.Task, meta.ID, meta.Owner)
	}
	title := meta.Title
	if !meta.TitleSetByUser {
		title, _, _ = strings.Cut(meta.CreatedAt, "T")
	}
	node := boards.FlowNode{
		ID:               meta.Task.FlowNodeID,
		Type:             boards.FlowNodeTypeAI,
		Title:            title,
		Status:           boards.FlowNodeStatusDraft,
		Chat:             meta.ID,
		ContainerProfile: meta.ContainerProfile,
		Settings: boards.FlowNodeSettings{
			Agent: meta.AgentVersion.AgentID, Harness: meta.Harness, ProfileID: meta.ProfileID, Model: meta.Model,
			Effort: meta.Effort, Permission: meta.PermissionMode, Folder: "/" + meta.Folder,
		},
	}
	return s.hybridflowStore.CreateFlowNode(ctx, meta.Task.Board, node, meta.Owner)
}

func (s *Service) discardTaskCreation(ctx context.Context, meta conversations.ConversationMeta) error {
	var err error
	if meta.TaskCreationPending {
		err = s.hybridflowStore.DeleteFlowNode(ctx, *meta.Task, meta.Owner)
	} else {
		err = s.hybridflowStore.UnlinkConversation(ctx, meta.ID, meta.Owner)
	}
	if err != nil {
		return err
	}
	return s.conversations.Delete(meta.ID)
}

// Reconcile unfinished conversation links when the registry opens. Listing other conversations
// stays available while a temporarily unreachable board store recovers.
func (s *Service) recoverTaskConversationCreations() {
	if !s.hybridflowStore.HasBoards() || !s.taskLinksMu.TryLock() {
		return
	}
	pending := s.conversations.PendingTaskLinks()
	if len(pending) == 0 {
		s.taskLinksMu.Unlock()
		return
	}
	go func() {
		defer s.taskLinksMu.Unlock()
		for _, meta := range pending {
			var err error
			if meta.ForkedFrom == "" {
				err = s.discardTaskCreation(context.Background(), meta)
			} else {
				var fork conversations.ConversationMeta
				fork, err = s.recoverTaskFork(context.Background(), meta)
				if err == nil && fork.ID != "" {
					s.broadcastConversation(fork)
				}
			}
			if err != nil {
				logging.LogMain.Warn("could not recover pending conversation link", "conversation", meta.ID, "error", err)
				return
			}
		}
	}()
}
