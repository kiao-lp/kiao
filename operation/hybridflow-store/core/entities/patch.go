package entities

// FlowNodePatch updates only named fields, preserving concurrent writes to other columns.
// The flow node revision guards conflicts, including task fields stored in a separate row.
// Nil leaves a field unchanged; ClearSpot and ClearComplexity explicitly clear values.
type FlowNodePatch struct {
	Title       *string
	Note        *string
	Value       *string
	ValueType   *string
	UISchema    *string
	RoleID      *string
	RoleKind    *RoleKind
	People      *[]string
	Description *string
	ClearOutput bool
	InputType   *string
	OutputType  *string
	Output      *string
	Type        *FlowNodeType
	// Tags replaces the whole ordered set.
	Tags        *[]string
	ScheduledAt *string
	Duration    *string
	Status      *FlowNodeStatus
	Repeatable  *bool
	// RecordCompletion orders a successful result whose status may be Ready.
	RecordCompletion bool
	ExecutionChat    *string

	Enabled              *bool
	NodeRunner           *string
	DeleteWorkflowFolder *bool

	Call             *CallOptions
	HarnessUsage     *HarnessUsageCondition
	ScriptType       *string
	Script           *string
	WorkingFolder    *string
	TimeoutSeconds   *int
	ContainerProfile *string
	Tests            *[]CardTestDefinition
	Environment      map[string]string // nil leaves the map untouched; an empty map clears it.
	MaxPasses        *int
	RemainingPasses  *int
	ResetPasses      bool
	// Next set to an empty string breaks the chain.
	Next *string
	// Nexts replaces the branch list on a gateway or limiter.
	Nexts *[]string
	// An empty map restores the default labels. Nil leaves retained links alone.
	BranchLabels map[string]string
	// Routes replaces the conditions on an exclusive gateway or the exit codes on a system script.
	Routes    *[]Route
	Spot      *Spot
	Size      *Size
	ClearSpot bool
	// Restoring a flow node reactivates its stored connections.
	Archived *bool

	// Task fields are ignored on non-task flow nodes.
	Body              *string
	Assignee          *string
	MultiPartTemplate *bool
	// Criteria replaces the whole list.
	Criteria        *[]SuccessCriterion
	Complexity      *int
	ClearComplexity bool
	Settings        *TaskSettings
	// ConversationID replaces the primary link on legacy and runner writes.
	ConversationID *string
	Conversation   *ConversationEdit
	// Transition replaces both halves of onSuccess together.
	Transition *Transition
	// WorkflowID set to an empty string ungroups the flow node without moving it.
	WorkflowID *string
}

func (p FlowNodePatch) ChangesConversations() bool {
	return p.ConversationID != nil || p.Conversation != nil
}

func (p FlowNodePatch) TouchesTask() bool {
	return p.Body != nil || p.Assignee != nil || p.MultiPartTemplate != nil || p.Criteria != nil || p.Complexity != nil || p.ClearComplexity ||
		p.Settings != nil || p.ChangesConversations() || p.Transition != nil
}

func (p FlowNodePatch) WithoutTask() FlowNodePatch {
	p.Body, p.Assignee, p.MultiPartTemplate, p.Criteria, p.Complexity, p.ClearComplexity = nil, nil, nil, nil, nil, false
	p.Settings, p.ConversationID, p.Conversation, p.Transition = nil, nil, nil, nil
	return p
}

// Empty patches must be refused rather than bumping the revision.
func (p FlowNodePatch) TouchesDisplay() bool {
	return p.Note != nil || p.Value != nil || p.ValueType != nil || p.UISchema != nil
}

func (p FlowNodePatch) WithoutDisplay() FlowNodePatch {
	p.Note, p.Value, p.ValueType, p.UISchema = nil, nil, nil, nil
	return p
}

func (p FlowNodePatch) Empty() bool {
	return p.Title == nil && p.Note == nil && p.Value == nil && p.ValueType == nil && p.UISchema == nil && p.InputType == nil && p.OutputType == nil && p.Output == nil && !p.ClearOutput && p.Type == nil && p.Tags == nil && p.ScheduledAt == nil && p.Duration == nil &&
		p.RoleID == nil && p.RoleKind == nil && p.People == nil && p.Description == nil &&
		p.Call == nil && p.HarnessUsage == nil && p.Enabled == nil && p.NodeRunner == nil && p.DeleteWorkflowFolder == nil &&
		p.ScriptType == nil && p.Script == nil && p.WorkingFolder == nil && p.TimeoutSeconds == nil && p.Environment == nil && p.ContainerProfile == nil && p.Tests == nil &&
		p.MaxPasses == nil && p.RemainingPasses == nil && !p.ResetPasses &&
		p.Status == nil && p.Repeatable == nil && !p.RecordCompletion && p.ExecutionChat == nil &&
		p.Next == nil && p.Nexts == nil && p.BranchLabels == nil && p.Routes == nil && p.Spot == nil && p.Size == nil && !p.ClearSpot &&
		p.Archived == nil &&
		!p.TouchesTask() && p.WorkflowID == nil
}

type BoardPatch struct {
	ContextGroupPatch
	Name            *string
	Slug            *string
	Status          *FlowNodeStatus
	LinkStyle       *BoardLinkStyle
	ShowStatuses    *bool
	ShowAgents      *bool
	ShowSchemaLinks *bool
	AIDefaults      *AIDefaults
	Conversation    *ConversationEdit
	// Boards are never deleted automatically: they retain the work history.
	Archive *bool
	// An empty folder ID moves the board to the top level.
	FolderID *string
}

func (p BoardPatch) Empty() bool {
	return p.Name == nil && p.Slug == nil && p.Status == nil && p.LinkStyle == nil &&
		p.ShowStatuses == nil && p.ShowAgents == nil && p.ShowSchemaLinks == nil &&
		p.AIDefaults == nil && p.Conversation == nil &&
		p.Archive == nil && p.FolderID == nil && p.ContextGroupPatch.Empty()
}
