package services

import (
	"context"
	"errors"
	"slices"
	"strings"

	"kiao/hybridflow-store/core/entities"
	"kiao/hybridflow-store/core/ports"
)

// FlowNodes is the flow node half of the core: what a flow node is made with, what may change about it, and
// the two calls a **play** is made of.
type FlowNodes struct {
	repo      ports.BoardRepository
	agents    ports.AgentLookup
	runners   ports.RunnerRepository
	workflows ports.WorkflowRepository
	clock     ports.Clock
	ids       ports.IDs
}

func NewFlowNodes(repo ports.BoardRepository, agents ports.AgentLookup, runners ports.RunnerRepository, workflows ports.WorkflowRepository, clock ports.Clock, ids ports.IDs) *FlowNodes {
	return &FlowNodes{repo: repo, agents: agents, runners: runners, workflows: workflows, clock: clock, ids: ids}
}

// NewFlowNodeRequest is one flow node to be made.
type NewFlowNodeRequest struct {
	// ID is the identity the client minted, or empty to have one minted here.
	//
	// **A flow node's id comes from whoever made the flow node**, and the editor makes flow nodes in the browser:
	// that is what lets a flow node be drawn the instant it is typed rather than after a round trip, and
	// what lets flow nodes pasted from another instance keep the chains among them. A malformed id is
	// refused rather than replaced — a client that meant to name a flow node and was quietly given
	// another id would select the wrong one, or none.
	ID    string
	Title string
	// Type is what kind of flow node it is; empty is read off the settings, the way a document saying no
	// type is read — a named agent makes it AI, and nothing at all makes it Human.
	Type        string
	Tags        []string
	ScheduledAt string
	Duration    string
	Spot        *entities.Spot
	Size        *entities.Size
	Status      string
	Repeatable  bool

	Enabled              bool
	DeleteWorkflowFolder bool

	Call             *entities.CallOptions
	HarnessUsage     *entities.HarnessUsageCondition
	ScriptType       string
	Script           string
	WorkingFolder    string
	TimeoutSeconds   *int
	ContainerProfile string
	Environment      map[string]string
	Tests            []entities.CardTestDefinition
	MaxPasses        *int
	RemainingPasses  *int
	// Archived records remain outside the active graph until restored.
	Archived bool
	// Next is the flow node played after this one. It may name a flow node being created in the same call,
	// which is what a pasted chain is.
	Next string
	// Nexts links branches of a gateway or limiter, including flow nodes in the same creation batch.
	Nexts        []string
	BranchLabels map[string]string
	Routes       []entities.Route
	// Workflow is the workflow the flow node is grouped in — one of this board — or empty for none.
	// What a flow node made inside a rectangle says.
	Workflow string

	Note        string
	Value       string
	ValueType   string
	UISchema    string
	RoleID      string
	RoleKind    entities.RoleKind
	People      []string
	Description string

	InputType   string
	OutputType  string
	SavedOutput string // A board clipboard can carry previously stored output.

	// ── the task's own ────────────────────────────────────────────────────────
	//
	// Given for a flow node that turns out to be a Shutdown or a Scheduler, they are dropped: those two
	// describe no work, so there is no task to put them on.
	Body              string
	Assignee          string
	MultiPartTemplate bool
	Criteria          []entities.SuccessCriterion
	// Complexity is the task's estimation, or nil for none. Read forgivingly: anything outside
	// the Fibonacci suite is no complexity at all.
	Complexity *int
	Settings   entities.TaskSettings
	// Moves within a store carry the task’s conversation links to the destination.
	ConversationID           string
	SecondaryConversationIDs []string
	Transition               entities.Transition
}

func (r *NewFlowNodeRequest) applyDefaults(defaults entities.AIDefaults) {
	if entities.ReadFlowNodeType(r.Type, r.Settings) == entities.FlowNodeAI {
		r.Settings = defaults.Apply(r.Settings)
	}
}

// Create files flow nodes on a board. Several at once because a paste of six flow nodes is one gesture: one
// transaction, one change to the board.
func (t *FlowNodes) Create(ctx context.Context, boardID string, reqs []NewFlowNodeRequest, actor string) ([]entities.FlowNode, error) {
	flowNodes, err := t.PrepareCreate(ctx, boardID, reqs)
	if err != nil {
		return nil, err
	}
	if err := t.repo.CreateFlowNodes(ctx, flowNodePointers(flowNodes), actor); err != nil {
		return nil, err
	}
	return flowNodes, nil
}

// PrepareCreate runs the same reference, schedule and topology checks for a preview and a write.
func (t *FlowNodes) PrepareCreate(ctx context.Context, boardID string, reqs []NewFlowNodeRequest) ([]entities.FlowNode, error) {
	if len(reqs) == 0 {
		return nil, entities.Invalidf("no flow node to create")
	}
	board, err := t.repo.FindBoard(ctx, boardID)
	if err != nil {
		return nil, err
	}
	reqs = slices.Clone(reqs)
	for i := range reqs {
		req := &reqs[i]
		req.applyDefaults(board.AIDefaults)
		if err := t.agentOf(ctx, req.Settings); err != nil {
			return nil, err
		}
		if err := t.runnerOf(ctx, req.Settings); err != nil {
			return nil, err
		}
		if err := CheckWorkflow(ctx, t.workflows, board.ID, req.Workflow); err != nil {
			return nil, err
		}
	}
	flowNodes, err := t.prepareFlowNodes(ctx, board.ID, reqs)
	if err != nil {
		return nil, err
	}
	for _, node := range flowNodes {
		if err := t.checkCallTarget(ctx, node.Call, flowNodes); err != nil {
			return nil, err
		}
	}
	if err := t.checkNewCards(ctx, board.ID, flowNodes); err != nil {
		return nil, err
	}
	return flowNodes, nil
}

// Validate a new selection. Saved copies can retain a missing target for repair.
func (t *FlowNodes) checkCallTarget(ctx context.Context, call *entities.CallOptions, batch []entities.FlowNode) error {
	if call == nil || call.StartID == "" {
		return nil
	}
	for i := range batch {
		if target := &batch[i]; target.ID == call.StartID {
			if !target.Type.IsStartEvent() {
				return entities.Invalidf("a Call task must target a start event")
			}
			return nil
		}
	}
	target, err := t.repo.FindFlowNode(ctx, call.StartID)
	if err != nil {
		return err
	}
	if target.Archived || !target.Type.IsStartEvent() {
		return entities.Invalidf("choose an active start event")
	}
	board, err := t.repo.FindBoard(ctx, target.BoardID)
	if err != nil {
		return err
	}
	if board.Archived() {
		return entities.Invalidf("choose a start event on an active board")
	}
	return nil
}

func (t *FlowNodes) prepareFlowNodes(ctx context.Context, boardID string, reqs []NewFlowNodeRequest) ([]entities.FlowNode, error) {
	now := t.clock.Now()
	flowNodes := make([]entities.FlowNode, 0, len(reqs))
	for _, req := range reqs {
		if err := entities.ValidateSchedule(req.ScheduledAt, req.Duration); err != nil {
			return nil, err
		}
		flowNodeType := entities.ReadFlowNodeType(req.Type, req.Settings)
		if err := flowNodeType.Validate(); err != nil {
			return nil, err
		}
		req.Assignee = strings.TrimSpace(req.Assignee)
		if req.Assignee != "" && !flowNodeType.IsManualTask() {
			return nil, entities.Invalidf("assignee is available on Human and Hybrid tasks")
		}
		if err := req.Call.Validate(flowNodeType); err != nil {
			return nil, err
		}
		if req.HarnessUsage != nil && flowNodeType != entities.FlowNodeHarnessUsage {
			return nil, entities.Invalidf("harnessUsage belongs on a Harness usage event")
		}
		if req.Enabled && flowNodeType != entities.FlowNodeKiaoReady {
			return nil, entities.Invalidf("enabled belongs on a Kiao Ready event")
		}
		if req.DeleteWorkflowFolder && flowNodeType != entities.FlowNodeEnd {
			return nil, entities.Invalidf("deleteWorkflowFolder belongs on an End event")
		}
		if err := req.HarnessUsage.Validate(); err != nil {
			return nil, err
		}
		id := strings.TrimSpace(req.ID)
		if id == "" {
			id = t.ids.NewID()
		} else if !entities.ValidID(id) {
			return nil, entities.Invalidf("%q is not an id this store can hold", req.ID)
		}
		title, tags, note, value, valueType := strings.TrimSpace(req.Title), entities.ReadTags(req.Tags), "", "", ""
		scheduledAt, duration := req.ScheduledAt, req.Duration
		if flowNodeType.IsDisplay() {
			scheduledAt, duration = "", ""
			tags = nil
		}
		var roleID, description string
		var roleKind entities.RoleKind
		var people []string
		var err error
		switch flowNodeType {
		case entities.FlowNodeNote:
			title, note = "", req.Note
		case entities.FlowNodeValue:
			parsed, err := entities.ReadValueJSON(req.Value)
			if err != nil {
				return nil, err
			}
			value = parsed
			valueType = strings.TrimSpace(req.ValueType)
			if entities.ReadValueType(valueType) != valueType {
				return nil, entities.Invalidf("value type %q is not \"json-schema\" or a value id", req.ValueType)
			}
		case entities.FlowNodeRole:
			roleID, err = entities.ReadRoleID(req.RoleID)
			if err != nil {
				return nil, err
			}
			roleKind, err = entities.ReadRoleKind(req.RoleKind)
			if err != nil {
				return nil, err
			}
			people, err = entities.ReadRolePeople(req.People)
			if err != nil {
				return nil, err
			}
			description = strings.TrimSpace(req.Description)
		}
		inputType, outputType, err := dataTypes(flowNodeType, req.InputType, req.OutputType)
		if err != nil {
			return nil, err
		}
		node := entities.FlowNode{
			ID: id, BoardID: boardID,
			Title: title, Type: flowNodeType, Note: note, Value: value, ValueType: valueType, Tags: tags,
			RoleID:      roleID,
			RoleKind:    roleKind,
			People:      people,
			Description: description,
			InputType:   inputType,
			OutputType:  outputType,
			Task:        taskOf(req, flowNodeType, t.ids.NewID),
			ScheduledAt: entities.ReadSchedule(scheduledAt),
			Duration:    entities.ReadDuration(duration),
			Call:        req.Call, HarnessUsage: req.HarnessUsage, Enabled: req.Enabled, DeleteWorkflowFolder: req.DeleteWorkflowFolder,
			Spot: req.Spot, Size: req.Size, Status: flowNodeType.NormalizeStatus(entities.ReadFlowNodeStatus(req.Status)),
			Repeatable: flowNodeType.Repeatable(req.Repeatable),
			Archived:   req.Archived,
			Next:       entities.NextFor(req.Next, flowNodeType),
			Nexts:      entities.NextsFor(req.Nexts, flowNodeType),
			Routes:     req.Routes,
			WorkflowID: strings.TrimSpace(req.Workflow),
			CreatedAt:  now, UpdatedAt: now, Revision: 1,
		}
		if flowNodeType.HasNodeRunner() {
			node.NodeRunner = req.Settings.Runner
		}
		node.BranchLabels, err = node.ReadBranchLabels(req.BranchLabels)
		if err != nil {
			return nil, err
		}
		node.UISchema, err = entities.ReadUISchema(req.UISchema, node.IsSchemaValue())
		if err != nil {
			return nil, err
		}
		if err := initLimiter(&node, req.MaxPasses, req.RemainingPasses); err != nil {
			return nil, err
		}
		if err := entities.ValidateCardTests(flowNodeType, req.Tests); err != nil {
			return nil, err
		}
		node.Tests = req.Tests
		if flowNodeType == entities.FlowNodeAI {
			if err := validateProfile(&req.ContainerProfile); err != nil {
				return nil, err
			}
			node.ContainerProfile = req.ContainerProfile
		}
		if flowNodeType == entities.FlowNodeSystemScript {
			if err := validateSystemScript(&req.ScriptType, &req.Script, &req.WorkingFolder, req.TimeoutSeconds, req.Environment, &req.ContainerProfile); err != nil {
				return nil, err
			}
			node.ScriptType = scriptTypeOrDefault(req.ScriptType)
			node.Script, node.TimeoutSeconds = req.Script, defaultScriptTimeoutSeconds
			node.WorkingFolder = strings.TrimSpace(req.WorkingFolder)
			node.ContainerProfile = req.ContainerProfile
			node.Environment = req.Environment
			if req.TimeoutSeconds != nil {
				node.TimeoutSeconds = *req.TimeoutSeconds
			}
		}
		flowNodes = append(flowNodes, node)
	}
	for i := range flowNodes {
		node := &flowNodes[i]
		if err := node.ValidateRoutes(); err != nil {
			return nil, err
		}
		if node.Archived {
			continue
		}
		if err := t.checkDataTypes(ctx, node.InputType, node.OutputType, flowNodes); err != nil {
			return nil, err
		}
		if err := t.checkValueType(ctx, boardID, *node, flowNodes); err != nil {
			return nil, err
		}
	}
	return flowNodes, nil
}

func flowNodePointers(nodes []entities.FlowNode) []*entities.FlowNode {
	pointers := make([]*entities.FlowNode, len(nodes))
	for i := range nodes {
		pointers[i] = &nodes[i]
	}
	return pointers
}

// taskOf is the task a request describes, or nil where the flow node is not one: a Shutdown and a
// Scheduler are the board acting on its own machine, and what a request said about a description or
// an agent is dropped with the type rather than filed under a flow node that can never read it.
func taskOf(req NewFlowNodeRequest, flowNodeType entities.FlowNodeType, mint func() string) *entities.Task {
	if !flowNodeType.IsTask() {
		return nil
	}
	task := entities.Task{
		Body: req.Body, Assignee: req.Assignee, MultiPartTemplate: req.MultiPartTemplate,
		Criteria:      withCriterionIDs(req.Criteria, mint),
		Complexity:    entities.ReadComplexity(req.Complexity),
		Settings:      req.Settings,
		Conversations: entities.NewConversationLinks(req.ConversationID, req.SecondaryConversationIDs),
		Transition:    req.Transition,
	}.For(flowNodeType)
	return &task
}

// withCriterionIDs keeps the criteria a request describes and mints what the editor did not: a
// stored criterion always has both halves of its pair — the autogenerated id and the entered
// text. A pasted id is honoured, so a chain of edits keeps naming the same criterion.
func withCriterionIDs(said []entities.SuccessCriterion, mint func() string) []entities.SuccessCriterion {
	kept := entities.ReadSuccessCriteria(said)
	for i := range kept {
		if !entities.ValidID(kept[i].ID) {
			kept[i].ID = mint()
		}
	}
	return kept
}

// Board returns the active graph.
func (t *FlowNodes) Board(ctx context.Context, boardID string) ([]entities.FlowNode, error) {
	nodes, err := t.repo.ListFlowNodes(ctx, boardID)
	return entities.LiveFlowNodes(nodes), err
}

func (t *FlowNodes) TaskConversationIDs(ctx context.Context) ([]string, error) {
	return t.repo.TaskConversationIDs(ctx)
}

func (t *FlowNodes) ConversationTasks(ctx context.Context, id string) ([]entities.ConversationTask, error) {
	return t.repo.ConversationTasks(ctx, id)
}

func (t *FlowNodes) UnlinkConversation(ctx context.Context, id, actor string) error {
	return t.repo.UnlinkConversation(ctx, id, actor)
}

// Find permits direct access to an archive by ID. Active cards show only active links.
func (t *FlowNodes) Find(ctx context.Context, id string) (*entities.FlowNode, error) {
	return t.repo.FindFlowNode(ctx, id)
}

func (t *FlowNodes) AuditLog(ctx context.Context, id string) (string, error) {
	return t.repo.FlowNodeAuditLog(ctx, id)
}

// Patch changes the fields the patch names. What it enforces before writing is the four things
// a flow node cannot say whatever a client sends:
//
//   - **Every successor belongs to the same board.** This applies to single links and to each branch.
//   - **A flow node's links follow its type.** Gateways and limiters store outgoing links in Nexts.
//   - **Only a task is written with a task's fields.** A description, an agent or a chat named on
//     a flow node that is a Shutdown or a Scheduler is dropped: those two describe no work, so there is
//     nothing of theirs for any of it to be filed on.
//   - **A flow node's agent is an agent of this store.** A flow node naming an id nothing holds is refused
//     here, where the message can name the flow node, rather than at its first play. Its runner is a
//     runner of this store the same way.
func (t *FlowNodes) Patch(ctx context.Context, id string, patch entities.FlowNodePatch, expected *int64, actor string, run ...string) (*entities.FlowNode, error) {
	if patch.Conversation != nil {
		if patch.ConversationID != nil {
			return nil, entities.Invalidf("supply either chat or a conversation edit")
		}
		if err := patch.Conversation.Validate(); err != nil {
			return nil, err
		}
	}
	if patch.Empty() {
		return nil, entities.Invalidf("the patch changes nothing")
	}
	flowNode, err := t.repo.StoredFlowNode(ctx, id)
	if err != nil {
		return nil, err
	}
	remainsArchived := flowNode.Archived && (patch.Archived == nil || *patch.Archived)
	if remainsArchived && ((patch.Next != nil && *patch.Next != "") || (patch.Nexts != nil && len(*patch.Nexts) > 0)) {
		return nil, entities.Invalidf("restore the flow node before linking it")
	}
	if remainsArchived && patch.WorkflowID != nil && *patch.WorkflowID != "" {
		return nil, entities.Invalidf("restore the flow node before adding it to a workflow")
	}
	if patch.Tags != nil {
		tags := entities.ReadTags(*patch.Tags)
		patch.Tags = &tags
	}
	if err := entities.NormalizeSchedulePatch(&patch.ScheduledAt, &patch.Duration); err != nil {
		return nil, err
	}
	if edit := patch.Conversation; edit != nil && edit.Action == entities.ForkConversation {
		if flowNode.BoardID != edit.BoardID {
			return nil, entities.Conflictf("the source task is no longer on this board")
		}
		if (edit.Primary || flowNode.ContainerProfile != "") && edit.ContainerProfile != flowNode.ContainerProfile {
			return nil, entities.Conflictf("choose the task's execution profile for this fork")
		}
		if expected == nil {
			expected = &flowNode.Revision
		}
	}
	// The type after the patch, since it is what the chain is read against — changing a flow node to
	// Shutdown takes its chain off in the same write rather than in the next one.
	flowNodeType := flowNode.Type
	if patch.Type != nil {
		flowNodeType = *patch.Type
		if err := flowNodeType.Validate(); err != nil {
			return nil, err
		}
	}
	if patch.ExecutionChat != nil {
		chat := strings.TrimSpace(*patch.ExecutionChat)
		if chat == "" || patch.ChangesConversations() || patch.Type != nil || patch.Repeatable != nil {
			return nil, entities.Invalidf("an execution conversation requires a separate edit and a conversation ID")
		}
		if flowNodeType != entities.FlowNodeAI || !flowNode.Repeatable || len(run) == 0 || run[0] == "" || flowNode.RunID != run[0] {
			return nil, entities.Conflictf("the repeatable AI task is no longer held by this run")
		}
		if flowNode.Task == nil || flowNode.Task.Conversations.Primary == chat {
			return nil, entities.Invalidf("an execution conversation must be secondary")
		}
		patch.ExecutionChat = &chat
		patch.Conversation = &entities.ConversationEdit{ID: chat, Action: entities.AddConversation}
		if expected == nil {
			expected = &flowNode.Revision
		}
	}
	if patch.Status != nil || patch.Repeatable != nil || patch.Type != nil {
		if err := configureNodeStatus(flowNode, flowNodeType, &patch); err != nil {
			return nil, err
		}
		if expected == nil {
			expected = &flowNode.Revision
		}
	}
	if patch.Assignee != nil {
		if !flowNodeType.IsManualTask() {
			return nil, entities.Invalidf("assignee is available on Human and Hybrid tasks")
		}
		assignee := strings.TrimSpace(*patch.Assignee)
		patch.Assignee = &assignee
		// A concurrent type change can invalidate the assignee write.
		if patch.Type == nil && expected == nil {
			expected = &flowNode.Revision
		}
	} else if patch.Type != nil && (flowNodeType == entities.FlowNodeAI || flowNodeType == entities.FlowNodeCall) {
		empty := ""
		patch.Assignee = &empty
	}
	if patch.MaxPasses != nil || patch.ResetPasses || (patch.Type != nil && flowNodeType != flowNode.Type &&
		(flowNodeType == entities.FlowNodeLimiter || flowNode.Type == entities.FlowNodeLimiter)) {
		if err := configureLimiter(flowNode, flowNodeType, &patch); err != nil {
			return nil, err
		}
		if expected == nil {
			expected = &flowNode.Revision
		}
	}
	if patch.Call != nil {
		if err := patch.Call.Validate(flowNodeType); err != nil {
			return nil, err
		}
		if flowNode.Call == nil || patch.Call.StartID != flowNode.Call.StartID {
			if err := t.checkCallTarget(ctx, patch.Call, nil); err != nil {
				return nil, err
			}
		}
		if expected == nil {
			expected = &flowNode.Revision
		}
	}
	if patch.HarnessUsage != nil {
		if flowNodeType != entities.FlowNodeHarnessUsage {
			return nil, entities.Invalidf("harnessUsage belongs on a Harness usage event")
		}
		if err := patch.HarnessUsage.Validate(); err != nil {
			return nil, err
		}
		if patch.Type == nil && expected == nil {
			expected = &flowNode.Revision
		}
	}
	if flowNodeType.HasNodeRunner() && patch.Settings != nil {
		if err := t.runnerOf(ctx, *patch.Settings); err != nil {
			return nil, err
		}
		patch.NodeRunner = &patch.Settings.Runner
	}
	if patch.Enabled != nil || patch.NodeRunner != nil {
		if patch.Enabled != nil && flowNodeType != entities.FlowNodeKiaoReady {
			return nil, entities.Invalidf("enabled belongs on a Kiao Ready event")
		}
		if patch.Type == nil && expected == nil {
			expected = &flowNode.Revision
		}
	}
	if patch.DeleteWorkflowFolder != nil {
		if flowNodeType != entities.FlowNodeEnd {
			return nil, entities.Invalidf("deleteWorkflowFolder belongs on an End event")
		}
		if patch.Type == nil && expected == nil {
			expected = &flowNode.Revision
		}
	}
	if flowNodeType == entities.FlowNodeSystemScript {
		if err := validateSystemScript(patch.ScriptType, patch.Script, patch.WorkingFolder, patch.TimeoutSeconds, patch.Environment, patch.ContainerProfile); err != nil {
			return nil, err
		}
		if patch.WorkingFolder != nil {
			patch.WorkingFolder = new(strings.TrimSpace(*patch.WorkingFolder))
		}
		if patch.ScriptType != nil {
			patch.ScriptType = new(scriptTypeOrDefault(*patch.ScriptType))
		} else if flowNode.Type != flowNodeType {
			patch.ScriptType = new(entities.SystemScriptType)
		}
		if flowNode.Type != flowNodeType && patch.TimeoutSeconds == nil {
			defaultTimeout := defaultScriptTimeoutSeconds
			patch.TimeoutSeconds = &defaultTimeout
		}
	} else if flowNode.Type == entities.FlowNodeSystemScript {
		empty, zero := "", 0
		patch.ScriptType, patch.Script, patch.WorkingFolder, patch.TimeoutSeconds = &empty, &empty, &empty, &zero
		patch.Environment = map[string]string{}
	} else {
		patch.ScriptType, patch.Script, patch.WorkingFolder, patch.TimeoutSeconds = nil, nil, nil, nil
		patch.Environment = nil
	}
	if patch.Tests != nil {
		if err := entities.ValidateCardTests(flowNodeType, *patch.Tests); err != nil {
			return nil, err
		}
		if expected == nil {
			expected = &flowNode.Revision
		}
	} else if flowNodeType != flowNode.Type && len(flowNode.Tests) > 0 {
		patch.Tests = new([]entities.CardTestDefinition{})
	}
	if flowNodeType == entities.FlowNodeAI {
		if err := validateProfile(patch.ContainerProfile); err != nil {
			return nil, err
		}
	}
	if flowNodeType != entities.FlowNodeAI && flowNodeType != entities.FlowNodeSystemScript {
		patch.ContainerProfile = nil
		if flowNode.ContainerProfile != "" {
			patch.ContainerProfile = new("")
		}
	} else if flowNodeType != flowNode.Type && patch.ContainerProfile == nil {
		patch.ContainerProfile = new("")
	}
	if expected == nil && flowNodeType != flowNode.Type &&
		(flowNodeType == entities.FlowNodeAI || flowNode.Type == entities.FlowNodeAI || flowNodeType == entities.FlowNodeSystemScript || flowNode.Type == entities.FlowNodeSystemScript) {
		expected = &flowNode.Revision
	}
	if patch.Next != nil && flowNodeType.UsesSuccessorList() {
		// This type takes its successors from Nexts. Retyping clears the old Next below.
		patch.Next = nil
	}
	if patch.Next != nil {
		next := entities.NextFor(*patch.Next, flowNodeType)
		if next != "" {
			if err := t.sameBoard(ctx, flowNode.BoardID, next); err != nil {
				return nil, err
			}
		}
		patch.Next = &next
	} else if patch.Type != nil {
		// The type changed and the chain did not: it is re-read against the new type, because a
		// Shutdown carrying a successor is a flow node that says two contradictory things.
		if next := entities.NextFor(flowNode.Next, flowNodeType); next != flowNode.Next {
			patch.Next = &next
		}
	}
	if patch.Nexts != nil {
		if !flowNodeType.UsesSuccessorList() {
			if patch.Type != nil && flowNode.Type.UsesSuccessorList() {
				// The new type takes a single successor at most. Clear its stored branch list.
				patch.Nexts = &[]string{}
			} else {
				patch.Nexts = nil
			}
		} else {
			nexts := entities.NextsFor(*patch.Nexts, flowNodeType)
			for _, next := range nexts {
				if err := t.sameBoard(ctx, flowNode.BoardID, next); err != nil {
					return nil, err
				}
			}
			patch.Nexts = &nexts
		}
	} else if patch.Type != nil && !flowNodeType.UsesSuccessorList() && len(flowNode.Nexts) > 0 {
		// Retyped away and the branches did not: they go with the kind, the way the single chain
		// goes off a flow node retyped to Shutdown.
		patch.Nexts = &[]string{}
	}
	if patch.Type != nil && flowNode.Type != flowNodeType && patch.Routes == nil && len(flowNode.Routes) > 0 {
		patch.Routes = &[]entities.Route{}
	}
	if flowNode.Type != flowNodeType && patch.BranchLabels == nil && len(flowNode.BranchLabels) > 0 {
		patch.BranchLabels = map[string]string{}
	}
	if patch.Routes != nil || patch.BranchLabels != nil {
		changed := *flowNode
		changed.Type = flowNodeType
		if patch.Nexts != nil {
			changed.Nexts = *patch.Nexts
		}
		if patch.Routes != nil {
			changed.Routes = *patch.Routes
			if err := changed.ValidateRoutes(); err != nil {
				return nil, err
			}
		}
		patch.BranchLabels, err = changed.ReadBranchLabels(patch.BranchLabels)
		if err != nil {
			return nil, err
		}
		if expected == nil {
			expected = &flowNode.Revision
		}
	}
	if err := t.prepareDisplayPatch(ctx, flowNode, flowNodeType, &patch); err != nil {
		return nil, err
	}
	if err := t.prepareDataTypePatch(ctx, flowNode, flowNodeType, &patch); err != nil {
		return nil, err
	}
	if expected == nil && (patch.InputType != nil || patch.OutputType != nil || flowNodeType != flowNode.Type) {
		// A concurrent conversion can change which directions share a schema.
		expected = &flowNode.Revision
	}
	if flowNodeType != flowNode.Type {
		patch.ClearOutput = true
	}
	if patch.Output != nil {
		if !flowNodeType.IsManualTask() {
			return nil, entities.Invalidf("output is written by a Human or Hybrid task")
		}
		parsed, err := entities.ReadValueJSON(*patch.Output)
		if err != nil {
			return nil, err
		}
		patch.Output = &parsed
		patch.ClearOutput = false
	}
	// The task's fields, read against the type the flow node will have. A flow node that is not a task after
	// this patch is written without them, and one that becomes a task has a task made for it by the
	// store — empty where the patch named nothing, which is a flow node somebody has yet to describe.
	if !flowNodeType.IsTask() {
		if patch.Conversation != nil {
			return nil, entities.Conflictf("only a task can link a conversation")
		}
		patch = patch.WithoutTask()
	} else if patch.Transition != nil {
		transition := patch.Transition.For(flowNodeType)
		patch.Transition = &transition
	} else if patch.Type != nil && flowNode.Task != nil {
		// Retyping an AI task for manual work resets the AI handoff mode.
		if held := flowNode.Task.Transition; held.For(flowNodeType) != held {
			transition := held.For(flowNodeType)
			patch.Transition = &transition
		}
	}
	if flowNodeType.IsTask() {
		// The task's new halves, read the way a create reads them: empty texts dropped, missing
		// ids minted, and anything outside the Fibonacci suite read as no complexity at all —
		// which takes a complexity off rather than refusing the patch.
		if patch.Criteria != nil {
			minted := withCriterionIDs(*patch.Criteria, t.ids.NewID)
			patch.Criteria = &minted
		}
		if patch.Complexity != nil {
			if read := entities.ReadComplexity(patch.Complexity); read == nil {
				patch.Complexity, patch.ClearComplexity = nil, true
			} else {
				patch.Complexity = read
			}
		}
	}
	if patch.Empty() {
		// Everything the patch asked for was a task's, on a flow node that is not one.
		return nil, entities.Invalidf("the patch changes nothing this flow node has")
	}
	// The agent last, and only where the settings survived the type: a Shutdown sent an agent id
	// nothing holds should be told its settings were dropped, not told the agent is missing.
	if patch.Settings != nil {
		if flowNode.Task != nil && patch.Settings.Agent == flowNode.Task.Settings.Agent &&
			patch.Settings.Harness == "" && patch.Settings.ProfileID == "" {
			// Clients that predate the matrix still write a whole settings object.
			previous := flowNode.Task.Settings
			patch.Settings.Harness, patch.Settings.ProfileID = previous.Harness, previous.ProfileID
			if previous.Harness != "" && patch.Settings.Model == "" {
				patch.Settings.Model = previous.Model
			}
		}
		if flowNode.Task == nil || patch.Settings.Selection() != flowNode.Task.Settings.Selection() {
			if err := t.agentOf(ctx, *patch.Settings); err != nil {
				return nil, err
			}
		}
		if err := t.runnerOf(ctx, *patch.Settings); err != nil {
			return nil, err
		}
	}
	// The workflow it names is one of this board — or the empty string, which takes the flow node
	// out of whichever rectangle it was in.
	if patch.WorkflowID != nil && *patch.WorkflowID != "" {
		if err := CheckWorkflow(ctx, t.workflows, flowNode.BoardID, *patch.WorkflowID); err != nil {
			return nil, err
		}
	}
	if patch.Next != nil || patch.Nexts != nil || patch.Type != nil || patch.Archived != nil {
		changed := *flowNode
		if patch.Archived != nil {
			changed.Archived = *patch.Archived
		}
		changed.Type = flowNodeType
		if patch.Next != nil {
			changed.Next = *patch.Next
		}
		if patch.Nexts != nil {
			changed.Nexts = *patch.Nexts
		}
		if err := t.checkConnections(ctx, flowNode.BoardID, []entities.FlowNode{changed}); err != nil {
			return nil, err
		}
	}
	return t.repo.PatchFlowNode(ctx, id, patch, expected, actor)
}

// Chain links a flow node to the one played after it, or takes the link off with an empty target. Naming
// a flow node is the only thing that chains two of them.
//
// For gateways and limiters, a target appends a branch and an empty target clears the list.
// A system script replaces its single successor. Linking an existing branch is idempotent.
//
// The transition is left exactly where it was, chain or no chain. It says what becomes of this
// flow node's own conversation, which is the panel's question and not the line's: a flow node that ends its
// chat still ends it with a successor named, and a chain redrawn to another flow node hands on what it
// was handing on.
func (t *FlowNodes) Chain(ctx context.Context, fromID, toID string, actor string) (*entities.FlowNode, error) {
	flowNode, err := t.Find(ctx, fromID)
	if err != nil {
		return nil, err
	}
	if toID != "" {
		if flowNode.Archived {
			return nil, entities.Invalidf("restore the flow node before linking it")
		}
		if toID == fromID {
			return nil, entities.Invalidf("a flow node cannot be chained to itself")
		}
		if err := t.sameBoard(ctx, flowNode.BoardID, toID); err != nil {
			return nil, err
		}
	}
	if flowNode.Type.UsesSuccessorList() {
		return t.chainSuccessorList(ctx, flowNode, toID, actor)
	}
	next := entities.NextFor(toID, flowNode.Type)
	return t.Patch(ctx, fromID, entities.FlowNodePatch{Next: &next}, &flowNode.Revision, actor)
}

func (t *FlowNodes) chainSuccessorList(ctx context.Context, flowNode *entities.FlowNode, toID, actor string) (*entities.FlowNode, error) {
	nexts := []string{}
	if toID != "" {
		if flowNode.Type != entities.FlowNodeSystemScript {
			nexts = slices.Clone(flowNode.Nexts)
		}
		if !slices.Contains(nexts, toID) {
			nexts = append(nexts, toID)
		}
	}
	if slices.Equal(flowNode.Nexts, nexts) {
		return flowNode, nil
	}
	return t.Patch(ctx, flowNode.ID, entities.FlowNodePatch{Nexts: &nexts}, &flowNode.Revision, actor)
}

// Delete removes flow nodes. Chains onto them are broken by the schema rather than here, so a flow node
// removed by hand in SQL leaves no chain pointing at nothing either. A workflow left with no
// members goes with them: a rectangle with nothing in it is a shape nobody can pick up again,
// so the store does not keep it.
func (t *FlowNodes) Delete(ctx context.Context, ids []string, actor string) error {
	if len(ids) == 0 {
		return entities.Invalidf("no flow node to delete")
	}
	// The workflows the going flow nodes are grouped in, by board: emptiness is read off the board
	// afterwards, so a workflow with members left behind is kept. An id naming no flow node is passed
	// over here and refused below, where the delete itself decides.
	type membership struct{ board, workflow string }
	held := map[string]membership{}
	for _, id := range ids {
		flowNode, err := t.repo.FindFlowNode(ctx, id)
		if err != nil {
			continue
		}
		if !flowNode.Archived && flowNode.WorkflowID != "" {
			held[flowNode.WorkflowID] = membership{flowNode.BoardID, flowNode.WorkflowID}
		}
	}
	if err := t.repo.DeleteFlowNodes(ctx, ids, actor); err != nil {
		return err
	}
	for _, member := range held {
		kept, err := t.repo.ListFlowNodes(ctx, member.board)
		if err != nil {
			return err
		}
		empty := true
		for _, flowNode := range kept {
			if !flowNode.Archived && flowNode.WorkflowID == member.workflow {
				empty = false
				break
			}
		}
		if empty {
			if err := t.workflows.DeleteWorkflows(ctx, []string{member.workflow}, actor); err != nil &&
				!errors.Is(err, entities.ErrNotFound) {
				return err
			}
		}
	}
	return nil
}

// ── A play, in two calls ──────────────────────────────────────────────────────
//
// What a run does to a flow node is exactly two writes, and they are here rather than in the runner so
// that the rules hold whoever plays it — the service's own loop, a runner in another process, a
// person pressing Play twice.

// StartPlay requests an ordinary claim. Resuming a failed AI task requires Claim with its primary chat.
// Two runs reaching for the same flow node get one winner and one ErrFlowNodeHeld.
func (t *FlowNodes) StartPlay(ctx context.Context, flowNodeID, runID string, actor string, afterPredecessor ...bool) (*entities.FlowNode, error) {
	return t.Claim(ctx, flowNodeID, runID, actor, entities.ClaimOptions{AfterPredecessor: len(afterPredecessor) > 0 && afterPredecessor[0]})
}

func (t *FlowNodes) Claim(ctx context.Context, flowNodeID, runID, actor string, options entities.ClaimOptions) (*entities.FlowNode, error) {
	if runID == "" {
		return nil, entities.Invalidf("a play names the run it belongs to")
	}
	flowNode, err := t.repo.FindFlowNode(ctx, flowNodeID)
	if err != nil {
		return nil, err
	}
	if err := flowNode.Runnable(); err != nil {
		return nil, err
	}
	if flowNode.Type == entities.FlowNodeLimiter {
		return nil, entities.Invalidf("a limiter is played through its pass operation")
	}
	return t.repo.ClaimFlowNode(ctx, flowNodeID, runID, entities.StatusRunning, actor, options)
}

// EndPlay records a result under the run's claim. A recurring Scheduler
// retains its claim between successful occurrences.
func (t *FlowNodes) EndPlay(ctx context.Context, flowNodeID, runID, actor string, result entities.PlayResult) (*entities.FlowNode, error) {
	if runID == "" {
		return nil, entities.Invalidf("a completion names its run")
	}
	if err := result.ValidateOccurrence(); err != nil {
		return nil, err
	}
	if result.Status != entities.StatusDone {
		if result.Workflow != nil {
			return nil, entities.Invalidf("workflow values can only be updated by a successful play")
		}
		result.Output = ""
	}
	if result.Output != "" {
		var err error
		result.Output, err = entities.ReadValueJSON(result.Output)
		if err != nil {
			return nil, err
		}
	}
	if result.Workflow != nil {
		if err := result.Workflow.Validate(); err != nil {
			return nil, err
		}
	}
	return t.repo.ReleaseFlowNode(ctx, flowNodeID, runID, actor, result)
}

// SettleRun clears every flow node a run still holds. What a restart calls: the only thing that would
// have marked those flow nodes died with the process that was playing them, so they would say `running`
// for ever.
func (t *FlowNodes) SettleRun(ctx context.Context, runID string, actor string) (int, error) {
	return t.repo.ReleaseRun(ctx, runID, entities.StatusInterrupted, actor)
}

// Next is the flow node played after this one, or nil when the chain ends here. It is the run's own
// question, asked of the board rather than of a copy the run has been carrying: the flow node may have
// been re-chained, retyped or deleted while the turn ran. An archived successor ends the chain
// too: its link is hidden everywhere and playing through it would surface a hidden flow node.
func (t *FlowNodes) Next(ctx context.Context, flowNodeID string) (*entities.FlowNode, error) {
	flowNode, err := t.repo.FindFlowNode(ctx, flowNodeID)
	if err != nil {
		return nil, err
	}
	if flowNode.Archived || flowNode.Next == "" {
		return nil, nil
	}
	next, err := t.repo.FindFlowNode(ctx, flowNode.Next)
	if errors.Is(err, entities.ErrNotFound) {
		return nil, nil
	}
	if err == nil && next.Archived {
		return nil, nil
	}
	return next, err
}

// sameBoard refuses a chain onto a flow node that is not on this board.
func (t *FlowNodes) sameBoard(ctx context.Context, boardID, flowNodeID string) error {
	target, err := t.repo.FindFlowNode(ctx, flowNodeID)
	if err != nil {
		return err
	}
	if target.Archived {
		return entities.Invalidf("restore the successor before linking it")
	}
	if target.BoardID != boardID {
		return entities.Invalidf("flow node %s is on another board", flowNodeID)
	}
	return nil
}

// agentOf checks that the agent a flow node's settings name is an agent of this store — or is empty,
// which is a flow node that names none and is simply not played. A flow node written before managed agents,
// naming a harness rather than an id, reads that way too until its settings are next written: the
// reads stay forgiving, and the writes are what narrow.
func (t *FlowNodes) agentOf(ctx context.Context, settings entities.TaskSettings) error {
	return checkAgentSelection(ctx, t.agents, settings.Selection())
}

func checkAgentSelection(ctx context.Context, agents ports.AgentLookup, selection entities.AgentSelection) error {
	if selection.Harness != "" {
		if harness, ok := entities.ReadHarness(selection.Harness); !ok || string(harness) != selection.Harness {
			return entities.Invalidf("unknown harness %q", selection.Harness)
		}
	}
	if selection.ProfileID != "" && selection.Harness != string(entities.HarnessPi) {
		return entities.Invalidf("a profile requires the Pi harness")
	}
	if selection.Model != "" && selection.Harness == "" {
		return entities.Invalidf("select a harness for the model")
	}
	if selection.Agent == "" {
		if selection.Harness != "" {
			return entities.Invalidf("select an agent for the harness")
		}
		return nil
	}
	if _, err := agents.FindAgent(ctx, selection.Agent); err != nil {
		if !errors.Is(err, entities.ErrNotFound) {
			return err
		}
		return entities.NotFoundf("agent %s", selection.Agent)
	}
	return nil
}

// runnerOf checks that the runner a flow node's settings name is a runner of this store — or is empty,
// which is a flow node pinned nowhere and played wherever a Play is pressed.
func (t *FlowNodes) runnerOf(ctx context.Context, settings entities.TaskSettings) error {
	if settings.Runner == "" {
		return nil
	}
	if _, err := t.runners.FindRunner(ctx, settings.Runner); err != nil {
		return entities.NotFoundf("runner %s", settings.Runner)
	}
	return nil
}

func (t *FlowNodes) SchemaValues(ctx context.Context) ([]entities.SchemaValue, error) {
	return t.repo.ListSchemaValues(ctx)
}

func (t *FlowNodes) SchemaValue(ctx context.Context, id string) (*entities.FlowNode, error) {
	return findSchemaValue(ctx, t.repo, id)
}

func findSchemaValue(ctx context.Context, repo ports.BoardRepository, id string) (*entities.FlowNode, error) {
	node, err := repo.FindFlowNode(ctx, id)
	if err != nil {
		return nil, err
	}
	if node.Archived || !node.IsSchemaValue() {
		return nil, entities.Invalidf("value %s is not typed as JSON Schema", id)
	}
	return node, nil
}
