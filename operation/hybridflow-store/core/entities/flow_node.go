package entities

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"
	"time"
)

type FlowNodeType string

const SystemScriptType = "system"

type ClaimOptions struct {
	RunnerID            string
	BoardID             string
	AfterPredecessor    bool
	ResumeFailedChat    string
	ContainerProfiles   bool
	ContainerAgents     bool
	ScriptWorkingFolder bool
	ScriptTypes         bool
}

func (o ClaimOptions) CheckExecution(node *FlowNode) error {
	if node.Type == FlowNodeKiaoReady {
		if !node.Enabled {
			return Conflictf("Kiao Ready is disabled")
		}
	}
	if runner := node.Settings().Runner; runner != "" && runner != o.RunnerID {
		return Conflictf("the flow node is assigned to runner %s", runner)
	}
	if node.Type == FlowNodeSystemScript && node.ScriptType != SystemScriptType && node.ScriptType != "" && !o.ScriptTypes {
		return Invalidf("this script requires a runner with Python and Node.js support")
	}
	if node.Type == FlowNodeSystemScript && node.WorkingFolder != "" && !o.ScriptWorkingFolder {
		return Invalidf("this script requires a runner with working folder support")
	}
	if node.ContainerProfile != "" && node.Type == FlowNodeAI && !o.ContainerAgents {
		return Invalidf("this AI task requires a runner with container agent support")
	}
	if node.ContainerProfile != "" && !o.ContainerProfiles {
		return Invalidf("this script requires a runner with container profile support")
	}
	return nil
}

type PlayResult struct {
	// RepeatAt identifies a recurring occurrence that completes without releasing the claim.
	RepeatAt string
	Status   FlowNodeStatus
	Output   string
	Workflow *WorkflowUpdate
}

const (
	FlowNodeAI           FlowNodeType = "ai"
	FlowNodeHuman        FlowNodeType = "human"
	FlowNodeHybrid       FlowNodeType = "hybrid"
	FlowNodeCall         FlowNodeType = "call"
	FlowNodeSystemScript FlowNodeType = "system-script"
	FlowNodeStart        FlowNodeType = "start"
	FlowNodeKiaoReady    FlowNodeType = "kiao-ready"
	FlowNodeEnd          FlowNodeType = "end"
	FlowNodeShutdown     FlowNodeType = "shutdown"
	FlowNodeScheduler    FlowNodeType = "scheduler"
	FlowNodeHarnessUsage FlowNodeType = "harness-usage"
	// "gateway" is the persisted and API type value for a parallel gateway.
	FlowNodeParallelGateway  FlowNodeType = "gateway"
	FlowNodeExclusiveGateway FlowNodeType = "exclusive-gateway"
	FlowNodeLimiter          FlowNodeType = "limiter"
	FlowNodeNote             FlowNodeType = "note"
	FlowNodeValue            FlowNodeType = "value"
	FlowNodeRole             FlowNodeType = "role"
)

const FlowNodeTypeDefault = FlowNodeHuman

var flowNodeTypes = map[FlowNodeType]struct{}{
	FlowNodeAI: {}, FlowNodeHuman: {}, FlowNodeHybrid: {}, FlowNodeCall: {},
	FlowNodeStart: {}, FlowNodeKiaoReady: {}, FlowNodeEnd: {}, FlowNodeShutdown: {}, FlowNodeScheduler: {}, FlowNodeHarnessUsage: {},
	FlowNodeParallelGateway: {}, FlowNodeExclusiveGateway: {}, FlowNodeNote: {}, FlowNodeValue: {},
	FlowNodeLimiter: {}, FlowNodeRole: {}, FlowNodeSystemScript: {},
}

// SupportedFlowNodeTypes returns the types accepted by FlowNodeType.Validate.
func SupportedFlowNodeTypes() []FlowNodeType {
	return slices.Sorted(maps.Keys(flowNodeTypes))
}

// IsRetiredFlowNodeType identifies types to omit from portable copies.
func IsRetiredFlowNodeType(raw string) bool {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "bitbucket-pr-status", "bitbucket-commit-status":
		return true
	default:
		return false
	}
}

func (t FlowNodeType) Validate() error {
	if _, ok := flowNodeTypes[t]; !ok {
		return Invalidf("unsupported flow node type %q", t)
	}
	return nil
}

// ReadFlowNodeType preserves retired types for validation. For other unknown or absent
// types, Agent or Model implies AI and the default is Human.
func ReadFlowNodeType(said string, settings TaskSettings) FlowNodeType {
	t := FlowNodeType(strings.ToLower(strings.TrimSpace(said)))
	if _, ok := flowNodeTypes[t]; ok || IsRetiredFlowNodeType(said) {
		return t
	}
	if settings.Agent != "" || settings.Model != "" {
		return FlowNodeAI
	}
	return FlowNodeTypeDefault
}

func (t FlowNodeType) IsTask() bool { return t == FlowNodeAI || t.IsManualTask() || t == FlowNodeCall }

func (t FlowNodeType) IsManualTask() bool { return t == FlowNodeHuman || t == FlowNodeHybrid }

func (t FlowNodeType) ForHarness() bool { return t == FlowNodeAI }

func (t FlowNodeType) ConfigurableRepeatability() bool {
	return t == FlowNodeAI || t.IsManualTask() || t == FlowNodeSystemScript
}

func (t FlowNodeType) Repeatable(configured bool) bool {
	if t.ConfigurableRepeatability() {
		return configured
	}
	return t.RunsItself()
}

func (t FlowNodeType) IsDisplay() bool {
	return t == FlowNodeNote || t == FlowNodeValue || t == FlowNodeRole
}

func (t FlowNodeType) IsStartEvent() bool { return t == FlowNodeStart || t == FlowNodeKiaoReady }

// HasNodeRunner stores the assignment on a node without a task row.
func (t FlowNodeType) HasNodeRunner() bool {
	return t.IsStartEvent() || t == FlowNodeScheduler || t == FlowNodeSystemScript
}

func (t FlowNodeType) AcceptsPredecessor() bool { return !t.IsStartEvent() && !t.IsDisplay() }

// PassesInput identifies nodes that share one schema in both directions.
func (t FlowNodeType) PassesInput() bool {
	return t == FlowNodeCall || t == FlowNodeScheduler || t == FlowNodeHarnessUsage || t.Joins() || t == FlowNodeLimiter
}

func (t FlowNodeType) UsesSuccessorList() bool {
	return t == FlowNodeParallelGateway || t == FlowNodeExclusiveGateway || t == FlowNodeLimiter || t == FlowNodeSystemScript
}

func (t FlowNodeType) Joins() bool {
	return t == FlowNodeParallelGateway || t == FlowNodeExclusiveGateway
}

// RunsItself identifies flow nodes executed by the run without an agent turn.
func (t FlowNodeType) RunsItself() bool {
	return t == FlowNodeCall || t.IsStartEvent() || t == FlowNodeEnd || t == FlowNodeShutdown || t == FlowNodeScheduler || t == FlowNodeHarnessUsage || t.UsesSuccessorList()
}

// Chains reports whether this type accepts outgoing links.
func (t FlowNodeType) Chains() bool {
	return t != FlowNodeEnd && t != FlowNodeShutdown && !t.IsDisplay()
}

// HasTransition identifies flow nodes that own a conversation.
func (t FlowNodeType) HasTransition() bool { return t == FlowNodeAI }

// FlowNodeStatus includes waiting-refresh for a run held until the harness account's usage limit lifts.
// Blocked records a dependency and releases the run claim.
type FlowNodeStatus string

const (
	StatusDraft          FlowNodeStatus = "draft"
	StatusReady          FlowNodeStatus = "ready"
	StatusTodo           FlowNodeStatus = "todo"
	StatusBlocked        FlowNodeStatus = "blocked"
	StatusRunning        FlowNodeStatus = "running"
	StatusWaitingRefresh FlowNodeStatus = "waiting-refresh"
	StatusInterrupted    FlowNodeStatus = "interrupted"
	StatusDone           FlowNodeStatus = "done"
	StatusError          FlowNodeStatus = "error"
)

const FlowNodeStatusDefault = StatusReady

var flowNodeStatuses = map[FlowNodeStatus]bool{
	StatusDraft: true, StatusReady: true, StatusTodo: true, StatusBlocked: true, StatusRunning: true,
	StatusWaitingRefresh: true, StatusInterrupted: true, StatusDone: true, StatusError: true,
}

func (s FlowNodeStatus) Valid() bool { return flowNodeStatuses[s] }

func ReadFlowNodeStatus(said string) FlowNodeStatus {
	s := FlowNodeStatus(strings.TrimSpace(said))
	if s.Valid() {
		return s
	}
	return FlowNodeStatusDefault
}

func (t FlowNodeType) AllowsStatus(status FlowNodeStatus) bool {
	switch status {
	case StatusReady:
		return true
	case StatusRunning, StatusError:
		return !t.IsDisplay()
	case StatusDraft, StatusDone:
		return t.ConfigurableRepeatability()
	case StatusTodo:
		return t.IsManualTask()
	case StatusBlocked:
		return t.ForHarness() || t.IsManualTask()
	case StatusInterrupted:
		return t.ForHarness() || t == FlowNodeSystemScript
	case StatusWaitingRefresh:
		return t.ForHarness()
	}
	return false
}

// Import and retype accept older statuses or statuses from another kind.
func (t FlowNodeType) NormalizeStatus(status FlowNodeStatus) FlowNodeStatus {
	if t.AllowsStatus(status) {
		return status
	}
	return StatusReady
}

// Held prevents another run from taking the flow node, including while usage limits refresh.
func (s FlowNodeStatus) Held() bool { return s == StatusRunning || s == StatusWaitingRefresh }

// Playable reports whether a free execution flow node can start a new run.
func (s FlowNodeStatus) Playable() bool { return s == StatusReady || s == StatusDone }

func (s FlowNodeStatus) CanClaim(kind FlowNodeType, alreadyHeld, afterPredecessor bool) bool {
	if alreadyHeld {
		return s == StatusReady || s.Held()
	}
	restartable := kind == FlowNodeSystemScript || kind == FlowNodeKiaoReady || kind == FlowNodeCall
	return s.Playable() || ((kind == FlowNodeAI || kind == FlowNodeScheduler) && s == StatusInterrupted) ||
		(restartable && !afterPredecessor && (s == StatusInterrupted || s == StatusError))
}

// CheckStatus runs under the claim lock. A stale chat retry must never become a fresh play.
func (o ClaimOptions) CheckStatus(kind FlowNodeType, status FlowNodeStatus, alreadyHeld bool, primaryChat string) error {
	if o.ResumeFailedChat != "" {
		retry := status == StatusError && !alreadyHeld
		replay := alreadyHeld && status.Held()
		if kind != FlowNodeAI || o.AfterPredecessor || primaryChat != o.ResumeFailedChat || (!retry && !replay) {
			return Conflictf("the failed task or its conversation has changed")
		}
		return nil
	}
	if !status.CanClaim(kind, alreadyHeld, o.AfterPredecessor) {
		return Invalidf("the flow node stands at %q", status)
	}
	return nil
}

func NextFor(next string, t FlowNodeType) string {
	if !t.Chains() || t.UsesSuccessorList() {
		return ""
	}
	return next
}

// NextsFor keeps ordered, unique, nonempty successors for types that store a list.
// The service validates that they belong to the board.
func NextsFor(nexts []string, t FlowNodeType) []string {
	if !t.UsesSuccessorList() {
		return nil
	}
	var out []string
	seen := map[string]bool{}
	for _, next := range nexts {
		if id := strings.TrimSpace(next); id != "" && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

// Spot is a canvas position; a nil *Spot means unplaced.
type Spot struct {
	X int `json:"x"`
	Y int `json:"y"`
}

// Size is a card's resized dimensions. H zero keeps the card's natural height.
type Size struct{ W, H int }

// One-time datetimes and recurring rules use the runner's local clock.
var scheduleShape = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$`)

func ReadSchedule(said string) string {
	said = strings.TrimSpace(said)
	if nodeContextReference.MatchString(said) {
		return said
	}
	if recurringSchedule.MatchString(said) {
		return said
	}
	if !scheduleShape.MatchString(said) {
		return ""
	}
	return said[:16]
}

// FlowNode is independently versioned and updated field by field.
type FlowNode struct {
	ID      string
	BoardID string
	// Title is empty on note flow nodes.
	Title string
	Type  FlowNodeType
	// Note holds markdown on note flow nodes.
	Note string
	// Value holds canonical JSON text on value flow nodes.
	Value string
	// ValueType is "", ValueTypeJSONSchema, or the id of a value flow node typed as JSON Schema.
	ValueType string
	// UISchema holds optional form presentation on JSON Schema value cards.
	UISchema string
	// RoleID is the board-local reference key, independent of the flow node ID and title.
	RoleID      string
	RoleKind    RoleKind
	People      []string
	Description string
	// InputType and OutputType name JSON Schema values from any board.
	InputType  string
	OutputType string
	Output     string
	// Tags are ordered labels, not instance-specific IDs, so pasted flow nodes retain their meaning.
	Tags []string
	// Task holds the description and other fields shared by task types.
	Task *Task
	// ScheduledAt is normalized by ReadSchedule; empty for non-Scheduler flow nodes.
	ScheduledAt string
	Duration    string

	Enabled              bool
	NodeRunner           string
	DeleteWorkflowFolder bool

	Call             *CallOptions
	HarnessUsage     *HarnessUsageCondition
	ScriptType       string
	Script           string
	WorkingFolder    string
	TimeoutSeconds   int
	ContainerProfile string
	Environment      map[string]string
	Tests            []CardTestDefinition
	MaxPasses        int
	RemainingPasses  int

	Spot       *Spot
	Size       *Size
	Status     FlowNodeStatus
	Repeatable bool
	// Archived keeps the record for statistics and restoration outside the active graph.
	Archived bool
	// Next links a successor on flow nodes that accept a single outgoing link.
	Next string
	// Nexts holds the linked branches of flow nodes that split.
	Nexts []string
	// BranchLabels names outgoing links by successor ID, independently of route order.
	BranchLabels map[string]string
	// Routes match a CEL condition on an exclusive gateway or an exit code on a system script.
	Routes []Route
	// RunID is empty when free. Conditional claims ensure only one run holds the flow node.
	RunID     string
	ClaimedAt time.Time
	// Completion orders successful results across flow nodes for parallel gateway replays.
	Completion int64
	// ExecutionChat is the secondary conversation of the current or last repeatable AI attempt.
	ExecutionChat string
	// WorkflowID groups the flow node in at most one workflow; empty means ungrouped.
	WorkflowID string
	CreatedAt  time.Time
	UpdatedAt  time.Time
	// Revision increments on every flow node write, including Task changes.
	// Optimistic conflicts are per flow node; Task has no separate revision.
	Revision int64
}

type SchemaValue struct {
	ID        string
	Title     string
	Value     string
	UISchema  string
	BoardSlug string
	BoardName string
}

func (t *FlowNode) Settings() TaskSettings {
	if t.Type.HasNodeRunner() {
		return TaskSettings{Runner: t.NodeRunner}
	}
	if t.Task == nil {
		return TaskSettings{}
	}
	return t.Task.Settings
}

func (t *FlowNode) ConversationID() string {
	if t.Task == nil {
		return ""
	}
	if t.Repeatable {
		if slices.Contains(t.Task.Conversations.Secondary, t.ExecutionChat) {
			return t.ExecutionChat
		}
		return ""
	}
	return t.Task.Conversations.Primary
}

func (t FlowNode) Completed() bool {
	return t.Status == StatusDone || (t.Repeatable && t.Status == StatusReady && t.Completion > 0)
}

// StatusAfterPlay translates the runner's outcome into the node's state.
func (t FlowNode) StatusAfterPlay(outcome FlowNodeStatus) (FlowNodeStatus, error) {
	if (outcome == StatusDone && t.Repeatable) || (outcome == StatusInterrupted && !t.Type.AllowsStatus(outcome)) {
		return StatusReady, nil
	}
	if !t.Type.AllowsStatus(outcome) {
		return "", Invalidf("status %q is unavailable for %s", outcome, t.Type)
	}
	return outcome, nil
}

func (t FlowNode) KeepsExecutionChat(options ClaimOptions) bool {
	return t.Status == StatusInterrupted || options.ResumeFailedChat != ""
}

var (
	ErrFlowNodeNotRunnable    = errors.New("flow node cannot be played")
	ErrFlowNodeHeld           = errors.New("flow node is already being played")
	ErrParallelGatewayWaiting = Conflictf("the parallel gateway is waiting for its incoming branches")
	// ErrFlowNodeEmptyPrompt also ends a chain on a flow node that has already run.
	ErrFlowNodeEmptyPrompt = errors.New("flow node has nothing to send")
)

func (t *FlowNode) Prompt() string {
	if t.Task == nil {
		return ""
	}
	return t.Task.Prompt(t.Title)
}

// Runnable checks type requirements. Play also checks the flow node's status.
// An archived flow node is never runnable: it is hidden everywhere, and its chains are hidden too.
func (t *FlowNode) Runnable() error {
	if t.Archived {
		return fmt.Errorf("%w: an archived flow node is hidden and cannot be played", ErrFlowNodeNotRunnable)
	}
	switch t.Type {
	case FlowNodeAI:
		if !t.Settings().Complete() {
			return fmt.Errorf("%w: an AI flow node names an agent, an effort, a permission mode and a folder", ErrFlowNodeNotRunnable)
		}
		if t.Prompt() == "" {
			return ErrFlowNodeEmptyPrompt
		}
	case FlowNodeScheduler:
		if ReadSchedule(t.ScheduledAt) == "" && ReadDuration(t.Duration) == "" {
			return fmt.Errorf("%w: a Scheduler needs a duration, datetime or recurring schedule", ErrFlowNodeNotRunnable)
		}
	case FlowNodeCall:
		if t.Call == nil || t.Call.StartID == "" {
			return fmt.Errorf("%w: select a start event for the Call task", ErrFlowNodeNotRunnable)
		}
	case FlowNodeHarnessUsage:
		if !t.HarnessUsage.Complete() {
			return fmt.Errorf("%w: Harness usage needs a harness, limit, comparison and percentage", ErrFlowNodeNotRunnable)
		}
	case FlowNodeSystemScript:
		if strings.TrimSpace(t.Script) == "" {
			return fmt.Errorf("%w: a script needs source code to run", ErrFlowNodeNotRunnable)
		}
	case FlowNodeKiaoReady:
		if !t.Enabled {
			return fmt.Errorf("%w: Kiao Ready is disabled", ErrFlowNodeNotRunnable)
		}
	case FlowNodeStart, FlowNodeEnd, FlowNodeShutdown, FlowNodeParallelGateway, FlowNodeExclusiveGateway, FlowNodeLimiter:
	case FlowNodeNote, FlowNodeValue, FlowNodeRole:
		return fmt.Errorf("%w: a display flow node is never played", ErrFlowNodeNotRunnable)
	default:
		return fmt.Errorf("%w: a Human flow node is nobody's to play", ErrFlowNodeNotRunnable)
	}
	return nil
}

func ReadTags(said []string) []string {
	out := make([]string, 0, len(said))
	seen := map[string]bool{}
	for _, entry := range said {
		label := strings.Join(strings.Fields(entry), " ")
		if label == "" || seen[strings.ToLower(label)] {
			continue
		}
		seen[strings.ToLower(label)] = true
		out = append(out, label)
	}
	return out
}

const ValueTypeJSONSchema = "json-schema"

func ReadValueType(said string) string {
	said = strings.TrimSpace(said)
	if said == "" || said == ValueTypeJSONSchema || ValidID(said) {
		return said
	}
	return ""
}

func (t *FlowNode) IsSchemaValue() bool {
	return t.Type == FlowNodeValue && t.ValueType == ValueTypeJSONSchema
}

// ReadUISchema represents an absent presentation or an explicit JSON null as empty text.
func ReadUISchema(raw string, schemaCard bool) (string, error) {
	text := strings.TrimSpace(raw)
	if text == "" || text == "null" {
		return "", nil
	}
	if !schemaCard {
		return "", Invalidf("uiSchema belongs on a JSON Schema value card")
	}
	parsed, err := ReadValueJSON(text)
	if err != nil || parsed[0] != '{' {
		return "", Invalidf("uiSchema must be a JSON object")
	}
	return parsed, nil
}

func ReadValueJSON(raw string) (string, error) {
	said := strings.TrimSpace(raw)
	if said == "" {
		return "{}", nil
	}
	if !json.Valid([]byte(said)) {
		return "", Invalidf("value must be valid JSON")
	}
	var buf bytes.Buffer
	if err := json.Compact(&buf, []byte(said)); err != nil {
		return "", Invalidf("value must be valid JSON")
	}
	return buf.String(), nil
}

func FormatValueJSON(raw string) string {
	said := strings.TrimSpace(raw)
	if said == "" {
		return "{}"
	}
	var buf bytes.Buffer
	if err := json.Indent(&buf, []byte(said), "", "  "); err != nil {
		return said
	}
	return buf.String()
}

// Validate client-minted IDs before they can cause a database cast failure.
var uuidShape = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

func ValidID(id string) bool { return uuidShape.MatchString(strings.TrimSpace(id)) }
