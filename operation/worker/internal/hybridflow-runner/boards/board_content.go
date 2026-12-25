package boards

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	idgen "kiao/worker/internal/core/ids"
	"kiao/worker/internal/hybridflow-runner/bitbucket"
	"math"
	"regexp"
	"slices"
	"strings"
	"time"
)

const FlowNodeStatusDraft = "draft"

const FlowNodeStatusReady = "ready"

const FlowNodeStatusTodo = "todo"

const FlowNodeStatusBlocked = "blocked"

const FlowNodeStatusRunning = "running"

const FlowNodeStatusWaitingRefresh = "waiting-refresh"

const FlowNodeStatusInterrupted = "interrupted"

const FlowNodeStatusDone = "done"

const FlowNodeStatusError = "error"

const FlowNodeTypeAI = "ai"

const FlowNodeTypeSystemScript = "system-script"

const flowNodeTypeHuman = "human"

const flowNodeTypeShutdown = "shutdown"

const FlowNodeTypeStart = "start"

const FlowNodeTypeScheduler = "scheduler"

const FlowNodeTypeHarnessUsage = "harness-usage"

const FlowNodeTypeBitbucketPRStatus = "bitbucket-pr-status"

const FlowNodeTypeBitbucketCommitStatus = "bitbucket-commit-status"

// FlowNodeTypeParallelGateway keeps the hybridflow-store type value.
const FlowNodeTypeParallelGateway = "gateway"
const FlowNodeTypeExclusiveGateway = "exclusive-gateway"
const FlowNodeTypeLimiter = "limiter"

const flowNodeTypeNote = "note"

const flowNodeTypeValue = "value"

const flowNodeTypeRole = "role"

const TransitionContinue = "continue"

const TransitionEnd = "end"

// Read-only legacy spelling for continue with Compact enabled.
const legacyTransitionCompact = "compact"

// AI nodes require Agent, Effort, Permission and Folder; none defaults here.
type FlowNodeSettings struct {
	// Agent is a managed agent id resolved at each play (chain_agents.go).
	// Legacy flow nodes may name a harness here and supply Model.
	Agent     string `json:"agent,omitempty"`
	Harness   string `json:"harness,omitempty"`
	ProfileID string `json:"profileId,omitempty"`
	// Model selects a model on Harness. Legacy flow nodes pair it with the harness in Agent.
	Model      string `json:"model,omitempty"`
	Effort     string `json:"effort,omitempty"`
	Permission string `json:"permission,omitempty"`
	// Folder is the task folder's DCMS link or a context expression that supplies it.
	Folder string `json:"folder,omitempty"`
	// Runner pins a runner id; empty uses the runner where Play is pressed.
	// It does not affect playability.
	Runner string `json:"runner,omitempty"`
}

func (s FlowNodeSettings) playable() bool {
	return s.Agent != "" && s.Effort != "" && s.Permission != "" && s.Folder != ""
}

func (s FlowNodeSettings) empty() bool {
	return s.Agent == "" && s.Harness == "" && s.ProfileID == "" && s.Model == "" && s.Effort == "" && s.Permission == "" && s.Folder == "" &&
		s.Runner == ""
}

// FolderPath removes the slashes around a task folder link. "/" becomes the empty store path.
// Evaluate context expressions before using the result as a path.
func (s FlowNodeSettings) FolderPath() string {
	folder := strings.TrimSpace(s.Folder)
	if folder == "/" {
		return ""
	}
	return strings.Trim(folder, "/")
}

// flowNodeSuccess selects successors and conversation handling independently.
// Conversation handling also applies to flow nodes without successors.
type FlowNodeSuccess struct {
	FlowNode string
	// FlowNodes holds the ordered successors of a gateway or limiter.
	FlowNodes []string
	Mode      string
	// Compact sends /compact as a separate turn after success, before any fork.
	Compact bool
}

func (s FlowNodeSuccess) CarriesChat() bool {
	return s.Mode == TransitionContinue
}

// An empty mode means end for values constructed without unmarshalling.
func (s FlowNodeSuccess) says() bool {
	return s.FlowNode != "" || len(s.FlowNodes) > 0 ||
		(s.Mode != "" && s.Mode != TransitionEnd) || s.Compact
}

// A bare string names a successor and continues the chat. Legacy chat is read
// only beside a named successor; compact applies even without a successor.
func (s *FlowNodeSuccess) UnmarshalJSON(data []byte) error {
	var named string
	if err := json.Unmarshal(data, &named); err == nil {
		*s = FlowNodeSuccess{FlowNode: strings.TrimSpace(named), Mode: TransitionContinue}
		return nil
	}
	var raw struct {
		FlowNode  string   `json:"flowNode"`
		FlowNodes []string `json:"flowNodes"`
		Mode      string   `json:"mode"`
		Chat      string   `json:"chat"`
		Compact   bool     `json:"compact"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		*s = FlowNodeSuccess{Mode: TransitionEnd}
		return nil
	}
	flowNode := strings.TrimSpace(raw.FlowNode)
	mode, compact := readTransition(raw.Mode, raw.Chat, flowNode != "")
	*s = FlowNodeSuccess{FlowNode: flowNode, FlowNodes: readFlowNodes(raw.FlowNodes), Mode: mode, Compact: compact || raw.Compact}
	return nil
}

func readFlowNodes(raw []string) []string {
	var out []string
	seen := map[string]bool{}
	for _, entry := range raw {
		if id := strings.TrimSpace(entry); id != "" && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

// readTransition prefers mode, then legacy chat, then the legacy chain default.
func readTransition(mode, chat string, chained bool) (string, bool) {
	switch said := strings.TrimSpace(mode); said {
	case TransitionContinue, TransitionEnd:
		return said, false
	case legacyTransitionCompact:
		return TransitionContinue, true
	case "":
	default:
		// Unknown explicit modes (including legacy shutdown) end the chat;
		// do not fall through to the legacy continuation default.
		return TransitionEnd, false
	}
	if !chained {
		return TransitionEnd, false
	}
	switch strings.TrimSpace(chat) {
	case TransitionContinue, TransitionEnd:
		return strings.TrimSpace(chat), false
	case legacyTransitionCompact:
		return TransitionContinue, true
	}
	// Legacy chains without a mode continued the chat.
	return TransitionContinue, false
}

// Always write mode: omitting end on a chain would read back as legacy continue.
func (s FlowNodeSuccess) MarshalJSON() ([]byte, error) {
	fields := orderedFields{}
	if s.FlowNode != "" {
		fields = append(fields, orderedField{"flowNode", jsonOf(s.FlowNode)})
	}
	if len(s.FlowNodes) > 0 {
		fields = append(fields, orderedField{"flowNodes", jsonOf(s.FlowNodes)})
	}
	mode := s.Mode
	if mode == "" {
		mode = TransitionEnd
	}
	fields = append(fields, orderedField{"mode", jsonOf(mode)})
	if s.Compact {
		fields = append(fields, orderedField{"compact", jsonOf(true)})
	}
	return fields.MarshalJSON()
}

// flowNodeSpot uses pixels right and down from the canvas top left.
type FlowNodeSpot struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

// FlowNodeSize is preserved for the board. A zero height keeps the card's natural height.
type FlowNodeSize struct {
	W float64 `json:"w"`
	H float64 `json:"h,omitempty"`
}

type successCriterion struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

type Route struct {
	Condition string `json:"condition"`
	FlowNode  string `json:"flowNode"`
}

var taskComplexities = map[int]bool{1: true, 2: true, 3: true, 5: true, 8: true, 13: true, 21: true}

func readComplexity(raw json.RawMessage) *int {
	var said int
	if len(raw) == 0 || json.Unmarshal(raw, &said) != nil || !taskComplexities[said] {
		return nil
	}
	return &said
}

func readCriteria(raw json.RawMessage) []successCriterion {
	if len(raw) == 0 {
		return nil
	}
	var entries []json.RawMessage
	if err := json.Unmarshal(raw, &entries); err != nil {
		return nil
	}
	var out []successCriterion
	for _, entry := range entries {
		var criterion struct {
			ID   string `json:"id"`
			Text string `json:"text"`
		}
		if err := json.Unmarshal(entry, &criterion); err != nil {
			continue
		}
		if text := strings.TrimSpace(criterion.Text); text != "" {
			out = append(out, successCriterion{ID: strings.TrimSpace(criterion.ID), Text: text})
		}
	}
	return out
}

// flowNode is keyed by stable ID so edits during a turn still receive that turn's status.
type FlowNode struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	// Workflow names the group that supplies shared task values.
	Workflow string
	// Empty Type means human and is omitted when encoded.
	Type string
	// Tags are labels, not tag ids; preserved for the board, unused by the runner.
	Tags []string
	Note string
	// OutputType names a JSON Schema value from any board.
	OutputType string
	Output     json.RawMessage
	Routes     []Route
	ValueType  string
	// Value holds the raw JSON payload of a value flow node.
	Value    json.RawMessage
	UISchema json.RawMessage

	RoleID      string
	People      []string
	Description string
	// Body is the prompt description; play preserves it and stores responses in Chat.
	Body string `json:"body,omitempty"`
	// Assignee is display metadata for a Human task.
	Assignee string
	// Criteria accompany the prompt when present.
	Criteria []successCriterion
	// Complexity is optional Fibonacci estimation, never sent in the prompt.
	Complexity *int
	Settings   FlowNodeSettings
	// At is a Scheduler wall clock (YYYY-MM-DDTHH:mm), parsed in this process's location.
	At       string
	Duration string

	HarnessUsage      HarnessUsageCondition
	PullRequestID     string
	PullRequestStatus string
	CommitID          string
	CommitStatus      string
	ScriptType        string
	Script            string
	WorkingFolder     string
	TimeoutSeconds    int
	ContainerProfile  string
	Environment       map[string]string
	MaxPasses         int
	RemainingPasses   int
	Revision          int64
	Completion        int64
	// Spot is preserved for the board; nil means unplaced.
	Spot *FlowNodeSpot
	// Size is preserved for the board; nil means the kind's default width and natural height.
	Size *FlowNodeSize
	// Status is empty for ready.
	Status string
	// Archived hides the flow node everywhere without deleting it. The runner never plays it
	// and never follows a link to or from it.
	Archived bool `json:"archived,omitempty"`
	// Chat is written as soon as the conversation exists, so running work can be opened.
	Chat           string
	SecondaryChats []string
	// Run identifies the owning run; empty means free. It distinguishes live ownership
	// from a stale flow node left by a departed run.
	Run            string
	OnSuccess      FlowNodeSuccess
	invalidSuccess *FlowNodeSuccess
}

// UnmarshalJSON normalizes unknown statuses to ready and supplies missing ids.
func (t *FlowNode) UnmarshalJSON(data []byte) error {
	var raw struct {
		ID         string           `json:"id"`
		Title      string           `json:"title"`
		Workflow   string           `json:"workflow"`
		Type       string           `json:"type"`
		Tags       []string         `json:"tags"`
		Note       string           `json:"note"`
		Value      json.RawMessage  `json:"value"`
		UISchema   json.RawMessage  `json:"uiSchema"`
		OutputType string           `json:"outputType"`
		Output     json.RawMessage  `json:"output"`
		Routes     []Route          `json:"routes"`
		ValueType  string           `json:"valueType"`
		Body       string           `json:"body"`
		Assignee   string           `json:"assignee"`
		Criteria   json.RawMessage  `json:"criteria"`
		Complexity json.RawMessage  `json:"complexity"`
		Settings   FlowNodeSettings `json:"settings"`
		At         string           `json:"at"`
		Duration   string           `json:"duration"`
		Spot       json.RawMessage  `json:"spot"`
		Size       json.RawMessage  `json:"size"`
		Status     string           `json:"status"`
		Archived   bool             `json:"archived"`
		Chat       string           `json:"chat"`
		Run        string           `json:"run"`
		OnSuccess  FlowNodeSuccess  `json:"onSuccess"`

		SecondaryChats []string `json:"secondaryChats"`

		RoleID      string   `json:"roleId"`
		People      []string `json:"people"`
		Description string   `json:"description"`

		HarnessUsage HarnessUsageCondition `json:"harnessUsage"`

		PullRequestID     string            `json:"pullRequestId"`
		PullRequestStatus string            `json:"pullRequestStatus"`
		CommitID          string            `json:"commitId"`
		CommitStatus      string            `json:"commitStatus"`
		ScriptType        string            `json:"scriptType"`
		Script            string            `json:"script"`
		WorkingFolder     string            `json:"workingFolder"`
		TimeoutSeconds    int               `json:"timeoutSeconds"`
		ContainerProfile  string            `json:"containerProfile"`
		Environment       map[string]string `json:"environment"`
		MaxPasses         int               `json:"maxPasses"`
		RemainingPasses   int               `json:"remainingPasses"`
		Revision          int64             `json:"revision"`
		Completion        int64             `json:"completion"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	flowNodeType := flowNodeTypeOf(raw.Type, raw.Settings)
	success := raw.OnSuccess
	var invalidSuccess *FlowNodeSuccess
	if connectionShapeError(flowNodeType, success) != "" {
		stored := success
		invalidSuccess = &stored
	}
	if success.Mode == "" {
		// Absent onSuccess bypasses its UnmarshalJSON, so supply its default here.
		success.Mode = TransitionEnd
	}
	// Match editor capabilities: only AI flow nodes have chats; shutdown has no successor.
	if flowNodeType != FlowNodeTypeAI {
		success.Mode, success.Compact = TransitionEnd, false
	}
	if flowNodeType == flowNodeTypeShutdown {
		success.FlowNode = ""
	}
	if isDisplay(flowNodeType) {
		success.FlowNode, success.FlowNodes = "", nil
	}
	if usesSuccessorList(flowNodeType) {
		success.FlowNode = ""
	} else {
		success.FlowNodes = nil
	}
	status := strings.TrimSpace(raw.Status)
	switch status {
	case FlowNodeStatusDraft, FlowNodeStatusTodo, FlowNodeStatusBlocked, FlowNodeStatusRunning,
		FlowNodeStatusWaitingRefresh, FlowNodeStatusInterrupted, FlowNodeStatusDone,
		FlowNodeStatusError:
	default:
		status = ""
	}
	id := strings.TrimSpace(raw.ID)
	if id == "" {
		id = NewFlowNodeID()
	}
	var criteria []successCriterion
	var complexity *int
	if flowNodeType != FlowNodeTypeStart && flowNodeType != flowNodeTypeShutdown && flowNodeType != FlowNodeTypeScheduler &&
		!IsPollingEvent(flowNodeType) && !isDisplay(flowNodeType) {
		criteria, complexity = readCriteria(raw.Criteria), readComplexity(raw.Complexity)
	}
	title := raw.Title
	tags := readTags(raw.Tags)
	if flowNodeType == flowNodeTypeNote {
		title = ""
	}
	if isDisplay(flowNodeType) {
		tags = nil
	}
	var assignee string
	if flowNodeType == flowNodeTypeHuman {
		assignee = strings.TrimSpace(raw.Assignee)
	}
	*t = FlowNode{
		ID:             id,
		Title:          title,
		Workflow:       strings.TrimSpace(raw.Workflow),
		Type:           flowNodeType,
		Tags:           tags,
		Note:           raw.Note,
		OutputType:     strings.TrimSpace(raw.OutputType),
		Output:         raw.Output,
		Routes:         raw.Routes,
		ValueType:      raw.ValueType,
		UISchema:       raw.UISchema,
		Value:          raw.Value,
		Body:           raw.Body,
		Assignee:       assignee,
		Criteria:       criteria,
		Complexity:     complexity,
		Settings:       raw.Settings,
		At:             readScheduleSetting(raw.At, readSchedule),
		Duration:       readScheduleSetting(raw.Duration, readDuration),
		Spot:           readSpot(raw.Spot),
		Size:           readSize(raw.Size),
		Status:         status,
		Completion:     raw.Completion,
		Revision:       raw.Revision,
		Archived:       raw.Archived,
		Chat:           strings.TrimSpace(raw.Chat),
		SecondaryChats: raw.SecondaryChats,
		Run:            strings.TrimSpace(raw.Run),
		OnSuccess:      success,
		invalidSuccess: invalidSuccess,
	}
	switch flowNodeType {
	case FlowNodeTypeHarnessUsage:
		t.HarnessUsage = raw.HarnessUsage
	case FlowNodeTypeBitbucketPRStatus:
		t.PullRequestID = strings.TrimSpace(raw.PullRequestID)
		t.PullRequestStatus = readBitbucketStatus(raw.PullRequestStatus)
	case FlowNodeTypeBitbucketCommitStatus:
		t.CommitID = strings.TrimSpace(raw.CommitID)
		t.CommitStatus = readBitbucketStatus(raw.CommitStatus)
	case FlowNodeTypeAI:
		t.ContainerProfile = raw.ContainerProfile
	case FlowNodeTypeSystemScript:
		t.ScriptType, t.Script, t.TimeoutSeconds = raw.ScriptType, raw.Script, raw.TimeoutSeconds
		t.WorkingFolder = strings.TrimSpace(raw.WorkingFolder)
		t.ContainerProfile = raw.ContainerProfile
		t.Environment = raw.Environment
	case FlowNodeTypeLimiter:
		t.MaxPasses, t.RemainingPasses = raw.MaxPasses, raw.RemainingPasses
	case flowNodeTypeRole:
		t.RoleID, t.People, t.Description = raw.RoleID, raw.People, raw.Description
	}
	return nil
}

// Unknown or absent type falls back to legacy agent/model inference.
func flowNodeTypeOf(said string, settings FlowNodeSettings) string {
	switch strings.ToLower(strings.TrimSpace(said)) {
	case FlowNodeTypeAI:
		return FlowNodeTypeAI
	case FlowNodeTypeSystemScript:
		return FlowNodeTypeSystemScript
	case flowNodeTypeHuman:
		return flowNodeTypeHuman
	case FlowNodeTypeStart:
		return FlowNodeTypeStart
	case flowNodeTypeShutdown:
		return flowNodeTypeShutdown
	case FlowNodeTypeScheduler:
		return FlowNodeTypeScheduler
	case FlowNodeTypeHarnessUsage:
		return FlowNodeTypeHarnessUsage
	case FlowNodeTypeBitbucketPRStatus:
		return FlowNodeTypeBitbucketPRStatus
	case FlowNodeTypeBitbucketCommitStatus:
		return FlowNodeTypeBitbucketCommitStatus
	case FlowNodeTypeParallelGateway:
		return FlowNodeTypeParallelGateway
	case FlowNodeTypeExclusiveGateway:
		return FlowNodeTypeExclusiveGateway
	case FlowNodeTypeLimiter:
		return FlowNodeTypeLimiter
	case flowNodeTypeNote:
		return flowNodeTypeNote
	case flowNodeTypeValue:
		return flowNodeTypeValue
	case flowNodeTypeRole:
		return flowNodeTypeRole
	}
	if settings.Agent != "" || settings.Model != "" {
		return FlowNodeTypeAI
	}
	return flowNodeTypeHuman
}

func isDisplay(kind string) bool {
	return kind == flowNodeTypeNote || kind == flowNodeTypeValue || kind == flowNodeTypeRole
}

func readTags(raw []string) []string {
	var tags []string
	for _, entry := range raw {
		label := strings.Join(strings.Fields(entry), " ")
		if label == "" {
			continue
		}
		seen := false
		for _, held := range tags {
			if strings.EqualFold(held, label) {
				seen = true
				break
			}
		}
		if !seen {
			tags = append(tags, label)
		}
	}
	return tags
}

// Read spot separately so malformed coordinates leave one flow node unplaced
// rather than rejecting the entire board.
func readSpot(raw json.RawMessage) *FlowNodeSpot {
	if len(raw) == 0 {
		return nil
	}
	var spot FlowNodeSpot
	if err := json.Unmarshal(raw, &spot); err != nil {
		return nil
	}
	if math.IsNaN(spot.X) || math.IsNaN(spot.Y) || math.IsInf(spot.X, 0) || math.IsInf(spot.Y, 0) {
		return nil
	}
	return &FlowNodeSpot{X: math.Round(spot.X), Y: math.Round(spot.Y)}
}

// Read size separately so malformed dimensions keep the flow node's default rather than rejecting
// the whole board.
func readSize(raw json.RawMessage) *FlowNodeSize {
	if len(raw) == 0 {
		return nil
	}
	var size FlowNodeSize
	if err := json.Unmarshal(raw, &size); err != nil {
		return nil
	}
	if math.IsNaN(size.W) || math.IsInf(size.W, 0) || size.W <= 0 {
		return nil
	}
	if math.IsNaN(size.H) || math.IsInf(size.H, 0) || size.H < 0 {
		size.H = 0
	}
	return &FlowNodeSize{W: math.Round(size.W), H: math.Round(size.H)}
}

func (t FlowNode) MarshalJSON() ([]byte, error) {
	fields := orderedFields{{"id", jsonOf(t.ID)}}
	fields = append(fields, orderedField{"title", jsonOf(t.Title)})
	if t.Workflow != "" {
		fields = append(fields, orderedField{"workflow", jsonOf(t.Workflow)})
	}
	if t.Type != "" && (t.Type != flowNodeTypeHuman || t.Assignee != "") {
		fields = append(fields, orderedField{"type", jsonOf(t.Type)})
	}
	if len(t.Tags) > 0 {
		fields = append(fields, orderedField{"tags", jsonOf(t.Tags)})
	}
	if t.Note != "" {
		fields = append(fields, orderedField{"note", jsonOf(t.Note)})
	}
	if len(t.Value) > 0 {
		fields = append(fields, orderedField{"value", t.Value})
	}
	if t.OutputType != "" {
		fields = append(fields, orderedField{"outputType", jsonOf(t.OutputType)})
	}
	if len(t.Output) > 0 {
		fields = append(fields, orderedField{"output", t.Output})
	}
	if len(t.Routes) > 0 {
		fields = append(fields, orderedField{"routes", jsonOf(t.Routes)})
	}
	if t.ValueType != "" {
		fields = append(fields, orderedField{"valueType", jsonOf(t.ValueType)})
	}
	if len(t.UISchema) > 0 {
		fields = append(fields, orderedField{"uiSchema", t.UISchema})
	}
	if t.Body != "" {
		fields = append(fields, orderedField{"body", jsonOf(t.Body)})
	}
	if t.Assignee != "" && flowNodeTypeOf(t.Type, t.Settings) == flowNodeTypeHuman {
		fields = append(fields, orderedField{"assignee", jsonOf(t.Assignee)})
	}
	if len(t.Criteria) > 0 {
		fields = append(fields, orderedField{"criteria", jsonOf(t.Criteria)})
	}
	if t.Complexity != nil {
		fields = append(fields, orderedField{"complexity", jsonOf(t.Complexity)})
	}
	if !t.Settings.empty() {
		fields = append(fields, orderedField{"settings", jsonOf(t.Settings)})
	}
	if t.At != "" {
		fields = append(fields, orderedField{"at", jsonOf(t.At)})
	}
	if t.Duration != "" {
		fields = append(fields, orderedField{"duration", jsonOf(t.Duration)})
	}
	switch t.Type {
	case FlowNodeTypeHarnessUsage:
		fields = append(fields, orderedField{"harnessUsage", jsonOf(t.HarnessUsage)})
	case FlowNodeTypeBitbucketPRStatus:
		if t.PullRequestID != "" {
			fields = append(fields, orderedField{"pullRequestId", jsonOf(t.PullRequestID)})
		}
		if t.PullRequestStatus != "" {
			fields = append(fields, orderedField{"pullRequestStatus", jsonOf(t.PullRequestStatus)})
		}
	case FlowNodeTypeBitbucketCommitStatus:
		if t.CommitID != "" {
			fields = append(fields, orderedField{"commitId", jsonOf(t.CommitID)})
		}
		if t.CommitStatus != "" {
			fields = append(fields, orderedField{"commitStatus", jsonOf(t.CommitStatus)})
		}
	case FlowNodeTypeLimiter:
		fields = append(fields, orderedFields{
			{"maxPasses", jsonOf(t.MaxPasses)},
			{"remainingPasses", jsonOf(t.RemainingPasses)},
		}...)
	case FlowNodeTypeAI:
		if t.ContainerProfile != "" {
			fields = append(fields, orderedField{"containerProfile", jsonOf(t.ContainerProfile)})
		}
	case FlowNodeTypeSystemScript:
		fields = append(fields, orderedFields{
			{"script", jsonOf(t.Script)},
			{"timeoutSeconds", jsonOf(t.TimeoutSeconds)},
		}...)
		if t.ScriptType != "" {
			fields = append(fields, orderedField{"scriptType", jsonOf(t.ScriptType)})
		}
		if t.WorkingFolder != "" {
			fields = append(fields, orderedField{"workingFolder", jsonOf(t.WorkingFolder)})
		}
		if t.ContainerProfile != "" {
			fields = append(fields, orderedField{"containerProfile", jsonOf(t.ContainerProfile)})
		}
		if len(t.Environment) > 0 {
			fields = append(fields, orderedField{"environment", jsonOf(t.Environment)})
		}
	case flowNodeTypeRole:
		if t.RoleID != "" {
			fields = append(fields, orderedField{"roleId", jsonOf(t.RoleID)})
		}
		if len(t.People) > 0 {
			fields = append(fields, orderedField{"people", jsonOf(t.People)})
		}
		if t.Description != "" {
			fields = append(fields, orderedField{"description", jsonOf(t.Description)})
		}
	}
	if t.Spot != nil {
		fields = append(fields, orderedField{"spot", jsonOf(t.Spot)})
	}
	if t.Size != nil {
		fields = append(fields, orderedField{"size", jsonOf(t.Size)})
	}
	if t.Status != "" {
		fields = append(fields, orderedField{"status", jsonOf(t.Status)})
	}
	if t.Revision > 0 || t.Type == FlowNodeTypeLimiter {
		fields = append(fields, orderedField{"revision", jsonOf(t.Revision)})
	}
	if t.Completion > 0 {
		fields = append(fields, orderedField{"completion", jsonOf(t.Completion)})
	}
	if t.Archived {
		fields = append(fields, orderedField{"archived", jsonOf(true)})
	}
	if t.Chat != "" {
		fields = append(fields, orderedField{"chat", jsonOf(t.Chat)})
	}
	if len(t.SecondaryChats) != 0 {
		fields = append(fields, orderedField{"secondaryChats", jsonOf(t.SecondaryChats)})
	}
	if t.Run != "" {
		fields = append(fields, orderedField{"run", jsonOf(t.Run)})
	}
	success := t.OnSuccess
	if t.invalidSuccess != nil {
		success = *t.invalidSuccess
	}
	if success.says() {
		fields = append(fields, orderedField{"onSuccess", jsonOf(success)})
	}
	return fields.MarshalJSON()
}

type BoardContent struct {
	Board     *Board     `json:"board,omitempty"`
	FlowNodes []FlowNode `json:"flowNodes"`
	Workflows []Workflow `json:"workflows,omitempty"`
}

func (b *BoardContent) FlowNode(id string) *FlowNode {
	if id == "" {
		return nil
	}
	for i := range b.FlowNodes {
		if b.FlowNodes[i].ID == id {
			return &b.FlowNodes[i]
		}
	}
	return nil
}

// PredecessorsOf follows single links and branch lists in board order, excluding archived flow nodes.
func (b *BoardContent) PredecessorsOf(id string) []FlowNode {
	if target := b.FlowNode(id); target == nil || target.Archived {
		return nil
	}
	var out []FlowNode
	for _, flowNode := range b.FlowNodes {
		if flowNode.ID == id || flowNode.Archived {
			continue
		}
		if flowNode.OnSuccess.FlowNode == id {
			out = append(out, flowNode)
			continue
		}
		for _, next := range flowNode.OnSuccess.FlowNodes {
			if next == id {
				out = append(out, flowNode)
				break
			}
		}
	}
	return out
}

// PendingParallelGatewayInputs lists predecessor titles still blocking the parallel gateway.
// An automatic replay requires a new completion from each predecessor since the last firing.
func (b *BoardContent) PendingParallelGatewayInputs(node FlowNode, afterPredecessor bool) []string {
	replaying := node.Status == FlowNodeStatusDone && afterPredecessor
	var waiting []string
	for _, input := range b.PredecessorsOf(node.ID) {
		if input.Status != FlowNodeStatusDone || (replaying && input.Completion <= node.Completion) {
			waiting = append(waiting, "“"+input.Title+"”")
		}
	}
	return waiting
}

// successorsOf preserves successor order and omits missing flow nodes, ending those chains.
// Archived successors end the chain too: their link is hidden and never followed.
func (b *BoardContent) SuccessorsOf(flowNode FlowNode) []FlowNode {
	if flowNode.Archived {
		return nil
	}
	var out []FlowNode
	for _, id := range successorIDs(flowNode) {
		if next := b.FlowNode(id); next != nil && !next.Archived {
			out = append(out, *next)
		}
	}
	return out
}

func successorIDs(flowNode FlowNode) []string {
	if usesSuccessorList(flowNode.Type) {
		return flowNode.OnSuccess.FlowNodes
	}
	if flowNode.OnSuccess.FlowNode != "" {
		return []string{flowNode.OnSuccess.FlowNode}
	}
	return nil
}

func (b *BoardContent) SetStatus(id, status string) bool {
	flowNode := b.FlowNode(id)
	if flowNode == nil {
		return false
	}
	if status == FlowNodeStatusReady {
		status = ""
	}
	if flowNode.Status == status {
		return false
	}
	flowNode.Status = status
	if status == FlowNodeStatusDone {
		// Advance the cached order for writes waiting to reach hybridflow-store.
		var latest int64
		for _, node := range b.FlowNodes {
			latest = max(latest, node.Completion)
		}
		flowNode.Completion = latest + 1
	}
	return true
}

func (b *BoardContent) SetChat(id, chat string) bool {
	flowNode := b.FlowNode(id)
	if flowNode == nil || flowNode.Chat == chat {
		return false
	}
	flowNode.Chat = chat
	flowNode.SecondaryChats = slices.DeleteFunc(slices.Clone(flowNode.SecondaryChats), func(id string) bool { return id == chat })
	return true
}

// start is called before sending the prompt, once per play rather than per retry.
// Returning from waiting-refresh uses reopen within the same play.
func (b *BoardContent) Start(id string) bool {
	if node := b.FlowNode(id); node != nil && node.Status != FlowNodeStatusRunning && node.Status != FlowNodeStatusWaitingRefresh {
		node.Output = nil
		node.Chat = node.ChatForPlay()
	}
	return b.SetStatus(id, FlowNodeStatusRunning)
}

func (b *BoardContent) Hold(id string) bool {
	return b.SetStatus(id, FlowNodeStatusWaitingRefresh)
}

func (b *BoardContent) Reopen(id string) bool {
	return b.SetStatus(id, FlowNodeStatusRunning)
}

// complete requires an answered turn; errors use fail and user stops use interrupt.
func (b *BoardContent) complete(id string) bool {
	return b.SetStatus(id, FlowNodeStatusDone)
}

func (b *BoardContent) interrupt(id string) bool {
	return b.SetStatus(id, FlowNodeStatusInterrupted)
}

func (b *BoardContent) fail(id string) bool {
	return b.SetStatus(id, FlowNodeStatusError)
}

// flowNodePrompt sends the description, falling back to the title, plus criteria.
// Renaming a flow node with a description must not change its prompt.
func FlowNodePrompt(flowNode FlowNode) string {
	base := strings.TrimSpace(flowNode.Body)
	if base == "" {
		base = strings.TrimSpace(flowNode.Title)
	}
	var lines []string
	for _, criterion := range flowNode.Criteria {
		if text := strings.TrimSpace(criterion.Text); text != "" {
			lines = append(lines, text)
		}
	}
	if len(lines) == 0 {
		return base
	}
	criteria := "Success criteria:\n- " + strings.Join(lines, "\n- ")
	if base == "" {
		return criteria
	}
	return base + "\n\n" + criteria
}

func (t FlowNode) hasPrompt() bool { return FlowNodePrompt(t) != "" }

func (t FlowNode) IsAI() bool { return t.Type == FlowNodeTypeAI }

func (t FlowNode) IsHuman() bool { return t.Type == flowNodeTypeHuman }

func (t FlowNode) IsParallelGateway() bool { return t.Type == FlowNodeTypeParallelGateway }

func joins(kind string) bool {
	return kind == FlowNodeTypeParallelGateway || kind == FlowNodeTypeExclusiveGateway
}

func usesSuccessorList(kind string) bool {
	return joins(kind) || kind == FlowNodeTypeLimiter || kind == FlowNodeTypeSystemScript
}

func IsBitbucketEvent(kind string) bool {
	return kind == FlowNodeTypeBitbucketPRStatus || kind == FlowNodeTypeBitbucketCommitStatus
}

func IsPollingEvent(kind string) bool {
	return kind == FlowNodeTypeHarnessUsage || IsBitbucketEvent(kind)
}

// RunsItself identifies run-owned steps without a prompt, conversation or folder.
// AI and Human flow nodes are the tasks (work done by an agent or person).
func (t FlowNode) RunsItself() bool {
	return t.Type == FlowNodeTypeStart || t.Type == flowNodeTypeShutdown || t.Type == FlowNodeTypeScheduler ||
		IsPollingEvent(t.Type) || usesSuccessorList(t.Type)
}

// runnable checks type requirements only; status separately determines when to play.
// Archived flow nodes never run: they are hidden everywhere with their links.
func (t FlowNode) Runnable() bool {
	if t.Archived {
		return false
	}
	switch t.Type {
	case FlowNodeTypeAI:
		return t.Settings.playable()
	case FlowNodeTypeScheduler:
		return readScheduleSetting(t.At, readSchedule) != "" || readScheduleSetting(t.Duration, readDuration) != ""
	case FlowNodeTypeHarnessUsage:
		return t.HarnessUsage.Valid()
	case FlowNodeTypeBitbucketPRStatus:
		return (HasContextReference(t.PullRequestID) || bitbucket.ValidPullRequestID(t.PullRequestID)) &&
			(HasContextReference(t.PullRequestStatus) || bitbucket.ValidPullRequestStatus(t.PullRequestStatus))
	case FlowNodeTypeBitbucketCommitStatus:
		return (HasContextReference(t.CommitID) || bitbucket.ValidCommitID(t.CommitID)) &&
			(HasContextReference(t.CommitStatus) || bitbucket.ValidCommitStatus(t.CommitStatus))
	case FlowNodeTypeSystemScript:
		return strings.TrimSpace(t.Script) != "" && t.TimeoutSeconds > 0
	case FlowNodeTypeStart, flowNodeTypeShutdown, FlowNodeTypeParallelGateway, FlowNodeTypeExclusiveGateway:
		return true
	case FlowNodeTypeLimiter:
		return len(t.OnSuccess.FlowNodes) >= 1 && len(t.OnSuccess.FlowNodes) <= 2
	}
	return false
}

// Only AI flow nodes require a nonempty prompt; other types do not consume text.
func (t FlowNode) HasWork() bool { return !t.IsAI() || t.hasPrompt() }

// ChatForPlay excludes a completed AI task's previous conversation from a new play.
func (t FlowNode) ChatForPlay() string {
	if t.IsAI() && t.Status == FlowNodeStatusDone {
		return ""
	}
	return t.Chat
}

func readBitbucketStatus(raw string) string {
	said := strings.TrimSpace(raw)
	if HasContextReference(said) {
		return said
	}
	return strings.ToUpper(said)
}

func readScheduleSetting(raw string, readLiteral func(string) string) string {
	if HasContextReference(raw) {
		return strings.TrimSpace(raw)
	}
	return readLiteral(raw)
}

// ScheduledAt uses the runner's wall clock for absolute waits.
func (t FlowNode) ScheduledAt(values NodeContext) (time.Time, error) {
	if t.Duration != "" {
		value, err := values.RenderField("duration", t.Duration)
		if err != nil {
			return time.Time{}, err
		}
		duration := readDuration(value)
		if duration == "" {
			return time.Time{}, fmt.Errorf("duration must be positive, such as 30s, 15m or 1h30m")
		}
		wait, _ := time.ParseDuration(duration)
		return time.Now().Add(wait), nil
	}
	at, err := values.RenderField("scheduled datetime", t.At)
	if err != nil {
		return time.Time{}, err
	}
	when, err := time.ParseInLocation(scheduleLayout, readSchedule(at), time.Local)
	if err != nil {
		return time.Time{}, fmt.Errorf("scheduled datetime must be a local datetime such as 2026-10-16T22:00")
	}
	return when, nil
}

// datetime-local format: minutes, without zone or seconds.
const scheduleLayout = "2006-01-02T15:04"

// readSchedule accepts local datetimes, dropping optional seconds; invalid means unplayable.
func readSchedule(raw string) string {
	said := strings.TrimSpace(raw)
	if _, err := time.ParseInLocation(scheduleLayout, said, time.Local); err == nil {
		return said
	}
	if when, err := time.ParseInLocation("2006-01-02T15:04:05", said, time.Local); err == nil {
		return when.Format(scheduleLayout)
	}
	return ""
}

// newUUID returns a v4 UUID, or false on random-source failure for caller-specific fallback.
func newUUID() (string, bool) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", false
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	hexed := hex.EncodeToString(b[:])
	return hexed[0:8] + "-" + hexed[8:12] + "-" + hexed[12:16] + "-" + hexed[16:20] + "-" + hexed[20:], true
}

// NewFlowNodeID mints a v4 UUID like the editor's crypto.randomUUID.
func NewFlowNodeID() string {
	if id, ok := newUUID(); ok {
		return id
	}
	// IDs must remain unique: id-keyed operations collapse duplicate nodes.
	return "flow-node-" + idgen.NowMillisStr() + "-" + idgen.RandID()
}

// A stable usage report id makes spool replay idempotent. Empty lets the store
// mint an id that a replay cannot reuse.
func newUsageReportID() string {
	id, _ := newUUID()
	return id
}

type orderedField struct {
	key   string
	value json.RawMessage
}

// orderedFields preserves human-readable key order; a map would sort alphabetically.
type orderedFields []orderedField

func (f orderedFields) MarshalJSON() ([]byte, error) {
	var out bytes.Buffer
	out.WriteByte('{')
	for i, field := range f {
		if i > 0 {
			out.WriteByte(',')
		}
		key, err := json.Marshal(field.key)
		if err != nil {
			return nil, err
		}
		out.Write(key)
		out.WriteByte(':')
		out.Write(field.value)
	}
	out.WriteByte('}')
	return out.Bytes(), nil
}

func jsonOf(v any) json.RawMessage {
	data, err := json.Marshal(v)
	if err != nil {
		return json.RawMessage(`null`)
	}
	return data
}

// Keep the accepted duration units aligned with the board and store.
var scheduleDurationShape = regexp.MustCompile(`^(?:[0-9]+(?:\.[0-9]+)?(?:ms|s|m|h))+$`)

func readDuration(raw string) string {
	said := strings.TrimSpace(raw)
	if !scheduleDurationShape.MatchString(said) {
		return ""
	}
	wait, err := time.ParseDuration(said)
	if err != nil || wait <= 0 {
		return ""
	}
	return said
}
