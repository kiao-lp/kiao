package boards

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"kiao/worker/internal/core/credentials"
	"kiao/worker/internal/core/http"
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	"kiao/worker/internal/hybridflow-runner/harnesses/protocol"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// HybridflowStore is a client for the hybridflow-store HTTP API.
type HybridflowStore struct {
	config        *runnerconfig.Config
	ResourceURL   string
	ResourceToken string
	Base          string
	Token         string
	Client        *http.Client
}

// hybridflowCallTimeout bounds one call. Short, because every one of them is a single-row read or
// write on a database on the same network: a call that takes longer than this is a service that is
// down, and a run is better told so than left holding a flow node while it waits.
const hybridflowCallTimeout = 15 * time.Second

func NewHybridflowStore(base, token string) *HybridflowStore {
	return &HybridflowStore{
		Base:   strings.TrimRight(base, "/"),
		Token:  token,
		Client: &http.Client{Timeout: hybridflowCallTimeout},
	}
}

// ConfiguredStore resolves current credentials at the boundary of every upstream call.
func ConfiguredStore(cfg *runnerconfig.Config) *HybridflowStore {
	s := NewHybridflowStore(cfg.HybridflowURL, cfg.HybridflowToken)
	s.ResourceURL, s.ResourceToken = cfg.AgenticURL, cfg.AgenticToken
	s.config = cfg
	return s
}

func (s *HybridflowStore) Endpoint(path string) (string, string, string) {
	board := credentials.Values{URL: s.Base, Secret: s.Token}
	resource := credentials.Values{URL: s.ResourceURL, Secret: s.ResourceToken}
	if s.config != nil {
		board = s.config.Connection(credentials.Hybridflow)
		resource = s.config.Connection(credentials.ResourceManager)
	}
	if resource.URL != "" && (path == "/agents" || strings.HasPrefix(path, "/agents/") || strings.HasPrefix(path, "/agentic-resources")) {
		return strings.TrimRight(resource.URL, "/"), resource.Secret, "agentic-resource-manager"
	}
	return strings.TrimRight(board.URL, "/"), board.Secret, "hybridflow-store"
}

func (s *HybridflowStore) HasBoards() bool {
	if s == nil {
		return false
	}
	base, _, _ := s.Endpoint("/boards")
	return base != ""
}

var _ BoardStore = (*HybridflowStore)(nil)

func (s *HybridflowStore) Board(handle string) (*BoardContent, error) {
	return s.readBoard(handle, "")
}

func (s *HybridflowStore) Start(handle, flowNodeID, runID string, afterPredecessor ...bool) (*BoardContent, error) {
	return s.claim(handle, flowNodeID, runID, len(afterPredecessor) > 0 && afterPredecessor[0], "")
}

func (s *HybridflowStore) ResumeFailed(handle, flowNodeID, runID, chat string) (*BoardContent, error) {
	if chat == "" {
		return nil, errors.New("a failed task needs its original conversation to resume")
	}
	return s.claim(handle, flowNodeID, runID, false, chat)
}

func (s *HybridflowStore) claim(handle, flowNodeID, runID string, afterPredecessor bool, failedChat string) (*BoardContent, error) {
	payload := map[string]any{"run": runID, "agentPackage": true}
	if id := s.config.CurrentRunnerID(); id != "" {
		payload["runnerId"] = id
	}
	if afterPredecessor {
		payload["afterPredecessor"] = true
	}
	if failedChat != "" {
		payload["resumeFailedChat"] = failedChat
	}
	body, err := s.request(http.MethodPost, s.FlowNodePath(handle, flowNodeID)+"/play", runID, payload)
	if err != nil {
		return nil, err
	}
	board, err := s.readBoard(handle, runID)
	if err != nil {
		return nil, err
	}
	// The topology is live. Script source and call options come from the locked claim.
	if current := board.FlowNode(flowNodeID); current != nil && (current.Type == FlowNodeTypeSystemScript || current.Type == FlowNodeTypeCall) {
		var claimed FlowNode
		if current.Run != runID || current.Archived || json.Unmarshal(body, &claimed) != nil || claimed.ID != flowNodeID || claimed.Type != current.Type || claimed.Run != runID {
			if current.Type == FlowNodeTypeCall {
				return nil, errors.New("hybridflow-store did not confirm the Call task claim")
			}
			return nil, errors.New("hybridflow-store did not confirm the script claim")
		}
		claimed.OnSuccess, claimed.Routes = current.OnSuccess, current.Routes
		*current = claimed
	}
	return board, nil
}

func (s *HybridflowStore) Reopen(handle, flowNodeID, runID string) (*BoardContent, error) {
	return s.change(handle, runID, http.MethodPatch, s.FlowNodePath(handle, flowNodeID),
		map[string]string{"status": FlowNodeStatusRunning})
}

func (s *HybridflowStore) Hold(handle, flowNodeID, runID string) (*BoardContent, error) {
	return s.change(handle, runID, http.MethodPatch, s.FlowNodePath(handle, flowNodeID),
		map[string]string{"status": FlowNodeStatusWaitingRefresh})
}

func (s *HybridflowStore) Finish(handle, flowNodeID, runID string, result PlayResult) (*BoardContent, error) {
	payload := struct {
		Run string `json:"run"`
		PlayResult
	}{Run: runID, PlayResult: result}
	return s.change(handle, runID, http.MethodPost, s.FlowNodePath(handle, flowNodeID)+"/played", payload)
}

func (s *HybridflowStore) PassLimiter(ctx context.Context, handle, flowNodeID, runID string, revision int64, output json.RawMessage) (*FlowNode, string, error) {
	payload := struct {
		Revision int64           `json:"revision"`
		Output   json.RawMessage `json:"output,omitempty"`
	}{revision, output}
	body, err := s.requestContext(ctx, http.MethodPost, s.FlowNodePath(handle, flowNodeID)+"/pass", runID, payload)
	if err != nil {
		return nil, "", err
	}
	var result struct {
		FlowNode  FlowNode `json:"flowNode"`
		Successor *string  `json:"successor"`
	}
	if err := json.Unmarshal(body, &result); err != nil {
		return nil, "", fmt.Errorf("the limiter pass could not be read: %w", err)
	}
	if result.FlowNode.ID != flowNodeID || result.Successor == nil {
		return nil, "", fmt.Errorf("the limiter pass is missing the flow node or successor field")
	}
	return &result.FlowNode, *result.Successor, nil
}

func (s *HybridflowStore) Chat(handle, flowNodeID, chat string, runID ...string) (*BoardContent, error) {
	actor, patch := "", map[string]string{"chat": chat}
	if len(runID) > 0 && runID[0] != "" {
		actor = runID[0]
		patch = map[string]string{"executionChat": chat, "run": actor}
	}
	return s.change(handle, actor, http.MethodPatch, s.FlowNodePath(handle, flowNodeID), patch)
}

// Ready offers the flow node a turn again. The claim is the settle's to free — this only says the
// flow node is to be played — so no run travels as the actor: there is no run yet to name.
func (s *HybridflowStore) Ready(handle, flowNodeID string) (*BoardContent, error) {
	return s.change(handle, "", http.MethodPatch, s.FlowNodePath(handle, flowNodeID),
		map[string]string{"status": FlowNodeStatusReady})
}

func (s *HybridflowStore) Todo(handle, flowNodeID string) (*BoardContent, error) {
	return s.change(handle, "", http.MethodPatch, s.FlowNodePath(handle, flowNodeID),
		map[string]string{"status": FlowNodeStatusTodo})
}

// usagePayload is one turn's bill as the store files it. The names are the wire's — camelCase,
// like every other payload here — and the zeros stay home: the store reads an absent figure as
// none reported.
type UsagePayload struct {
	ID               string `json:"id,omitempty"`
	Run              string `json:"run,omitempty"`
	Model            string `json:"model,omitempty"`
	ReportedAt       string `json:"reportedAt,omitempty"`
	InputTokens      int64  `json:"inputTokens,omitempty"`
	OutputTokens     int64  `json:"outputTokens,omitempty"`
	CacheReadTokens  int64  `json:"cacheReadTokens,omitempty"`
	CacheWriteTokens int64  `json:"cacheWriteTokens,omitempty"`
	ReasoningTokens  int64  `json:"reasoningTokens,omitempty"`
	CostUsdMicros    *int64 `json:"costUsdMicros,omitempty"`
}

// ReportUsage files what a turn cost on the flow node it ran for: one call, and no board read back
// after it — the report changes no flow node, so there is no chain to work out. The run travels as
// the actor, so the filing is said in the run's name where anything asks.
func (s *HybridflowStore) ReportUsage(handle, flowNodeID string, report UsageReport) error {
	payload := UsagePayload{
		ID: report.ID, Run: report.RunID, Model: report.Model,
		InputTokens: report.InputTokens, OutputTokens: report.OutputTokens,
		CacheReadTokens: report.CacheReadTokens, CacheWriteTokens: report.CacheWriteTokens,
		ReasoningTokens: report.ReasoningTokens, CostUsdMicros: report.CostUsdMicros,
	}
	if !report.ReportedAt.IsZero() {
		payload.ReportedAt = report.ReportedAt.UTC().Format(time.RFC3339)
	}
	_, err := s.request(http.MethodPost, s.FlowNodePath(handle, flowNodeID)+"/usage", report.RunID, payload)
	return err
}

// Drop is Finish with the refusal swallowed. The service refuses a release from a run that does not
// hold the flow node, which is the guard this operation *is* — so a 409 here is the answer rather than a
// failure, and the board is read back so the caller still gets the chain.
func (s *HybridflowStore) Drop(handle, flowNodeID, runID string) (*BoardContent, error) {
	board, err := s.Finish(handle, flowNodeID, runID, PlayResult{Status: FlowNodeStatusInterrupted})
	var refused *httpkit.HTTPError
	if errors.As(err, &refused) && (refused.Status == http.StatusConflict || refused.Status == http.StatusNotFound) {
		return s.readBoard(handle, runID)
	}
	return board, err
}

func (s *HybridflowStore) SettleRun(runID string) (int, error) {
	body, err := s.request(http.MethodPost, "/runs/"+url.PathEscape(runID)+"/settle", runID, nil)
	if err != nil {
		return 0, err
	}
	var out struct {
		Settled int `json:"settled"`
	}
	if err := json.Unmarshal(body, &out); err != nil {
		return 0, fmt.Errorf("the settle answer could not be read: %w", err)
	}
	return out.Settled, nil
}

// managedAgent is one managed agent as the hybridflow-store answers it: the named definition of
// what plays a flow node. Only the fields a play runs on are read — the harness, the model and the
// standing instructions — and the rest of the answer is left unread.
type ManagedAgent struct {
	Archived     bool                 `json:"archived"`
	Published    *ManagedAgentVersion `json:"published"`
	ProfileID    string               `json:"profileId"`
	Name         string               `json:"name"`
	Harness      string               `json:"harness"`
	Model        string               `json:"model"`
	Instructions string               `json:"instructions"`
}

type AgentReleaseVersion string

// Older snapshots and transcript records stored the publication's position in the tag list.
func (v *AgentReleaseVersion) UnmarshalJSON(data []byte) error {
	var ordinal int64
	if json.Unmarshal(data, &ordinal) == nil {
		*v = ""
		return nil
	}
	return json.Unmarshal(data, (*string)(v))
}

type ManagedAgentVersion struct {
	ResolvedProfile   json.RawMessage     `json:"resolvedProfile,omitempty"`
	Path              string              `json:"path,omitempty"`
	Repository        string              `json:"repository,omitempty"`
	Commit            string              `json:"commit,omitempty"`
	DraftID           string              `json:"draftId,omitempty"`
	Tag               string              `json:"tag,omitempty"`
	LockDigest        string              `json:"lockDigest,omitempty"`
	Resources         map[string]string   `json:"resources,omitempty"`
	Effort            string              `json:"effort,omitempty"`
	ResolvedEffort    string              `json:"resolvedEffort,omitempty"`
	ResolvedModel     string              `json:"resolvedModel,omitempty"`
	ResolvedProfileID string              `json:"resolvedProfileId,omitempty"`
	AgentID           string              `json:"agentId"`
	Version           AgentReleaseVersion `json:"version,omitempty"`
	Name              string              `json:"name"`
	Harness           string              `json:"harness"`
	Harnesses         []string            `json:"harnesses,omitempty"`
	Supersedes        []string            `json:"supersedes,omitempty"`
	Model             string              `json:"model"`
	ProfileID         string              `json:"profileId,omitempty"`
	Description       string              `json:"description,omitempty"`
	Instructions      string              `json:"instructions,omitempty"`
	PublishedAt       string              `json:"publishedAt"`

	RequireHybridflow bool `json:"resolvedRequireHybridflow,omitempty"`
}

var agentReleaseTag = regexp.MustCompile(`^v[0-9]+\.[0-9]+\.[0-9]+$`)

func (v *ManagedAgentVersion) UnmarshalJSON(data []byte) error {
	type snapshot ManagedAgentVersion
	if err := json.Unmarshal(data, (*snapshot)(v)); err != nil {
		return err
	}
	if v.Version == "" && agentReleaseTag.MatchString(v.Tag) {
		v.Version = AgentReleaseVersion(strings.TrimPrefix(v.Tag, "v"))
	}
	return nil
}

func ConfiguredAgentVersion(version *ManagedAgentVersion, model, profileID, effort string) *ManagedAgentVersion {
	if version == nil {
		return nil
	}
	bound := *version
	bound.ResolvedModel, bound.ResolvedProfileID, bound.ResolvedEffort = model, profileID, effort
	return &bound
}

func (v *ManagedAgentVersion) ConversationModel(fallback string) string {
	return protocol.OrDefault(v.ResolvedModel, protocol.OrDefault(v.Model, fallback))
}

func (v *ManagedAgentVersion) HasPackage() bool {
	return v != nil && (v.Commit != "" || v.DraftID != "")
}

// Agent reads one managed agent, by id. A 404 is answered as ErrAgentUnknown rather than as an
// HTTP error, because the caller treats "no such agent" as a fork — a flow node written before managed
// agents names a harness rather than an id — and not as a failure.
func (s *HybridflowStore) Agent(id string) (*ManagedAgent, error) {
	body, err := s.request(http.MethodGet, "/agents/"+url.PathEscape(id), "", nil)
	if err != nil {
		var refused *httpkit.HTTPError
		if errors.As(err, &refused) && refused.Status == http.StatusNotFound {
			return nil, ErrAgentUnknown
		}
		return nil, err
	}
	var out ManagedAgent
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, fmt.Errorf("the agent could not be read: %w", err)
	}
	return &out, nil
}

// managedRunner is one runner as the hybridflow-store answers it. Only the name is read: the
// refusal a pinned flow node is met with names the runner it wanted, and an id nobody reads is no
// sentence.
type ManagedRunner struct {
	Name string `json:"name"`
}

// Runner reads one runner, by id. A 404 is answered as ErrRunnerUnknown rather than as an HTTP
// error, because the caller treats "no such runner" as a name it cannot resolve — the refusal
// then carries the id — and not as a failure.
func (s *HybridflowStore) Runner(id string) (*ManagedRunner, error) {
	body, err := s.request(http.MethodGet, "/runners/"+url.PathEscape(id), "", nil)
	if err != nil {
		var refused *httpkit.HTTPError
		if errors.As(err, &refused) && refused.Status == http.StatusNotFound {
			return nil, ErrRunnerUnknown
		}
		return nil, err
	}
	var out ManagedRunner
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, fmt.Errorf("the runner could not be read: %w", err)
	}
	return &out, nil
}

// Heartbeat tells the store this runner is alive: it stamps the runner's last seen with now. The
// body is empty — the id in the path is the whole of the request — and a 404 is the store's way
// of saying the runner has gone, which the caller reports rather than retries into.
func (s *HybridflowStore) Heartbeat(id string) error {
	_, err := s.request(http.MethodPost, "/runners/"+url.PathEscape(id)+"/heartbeat", "", nil)
	return err
}

func (s *HybridflowStore) BoardPath(handle string) string {
	return "/boards/" + url.PathEscape(handle)
}

func (s *HybridflowStore) FlowNodePath(handle, flowNodeID string) string {
	return s.BoardPath(handle) + "/flow-nodes/" + url.PathEscape(flowNodeID)
}

func (s *HybridflowStore) WorkflowPath(handle, workflowID string) string {
	return s.BoardPath(handle) + "/workflows/" + url.PathEscape(workflowID)
}

// change makes the write and then reads the board back, which is what the run's chain is worked out
// from. Two calls — a write and a read — and each of them a single row.
//
// The read is **after** the write and not part of it: a write answers with the flow node it changed, and
// a chain is a fact about the whole board, including the flow nodes somebody has moved since.
func (s *HybridflowStore) change(handle, actor, method, path string, payload any) (*BoardContent, error) {
	if _, err := s.request(method, path, actor, payload); err != nil {
		return nil, err
	}
	return s.readBoard(handle, actor)
}

func (s *HybridflowStore) readBoard(handle, actor string) (*BoardContent, error) {
	body, err := s.request(http.MethodGet, s.BoardPath(handle), actor, nil)
	if err != nil {
		return nil, err
	}
	var out BoardContent
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, fmt.Errorf("the board could not be read: %w", err)
	}
	return out.Active(), nil
}

// maxBoardBytes bounds an answer. A board's flow nodes are the length of it and are measured in
// kilobytes; eight megabytes is room for a very long one and a refusal for anything that is not a
// board.
const MaxBoardBytes = 8 << 20

func (s *HybridflowStore) request(method, path, actor string, payload any) ([]byte, error) {
	return s.requestContext(context.Background(), method, path, actor, payload)
}

func (s *HybridflowStore) requestContext(ctx context.Context, method, path, actor string, payload any) ([]byte, error) {
	var body io.Reader
	if payload != nil {
		encoded, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		body = bytes.NewReader(encoded)
	}
	base, token, serviceName := s.Endpoint(path)
	if base == "" {
		return nil, ErrNoHybridflowStore("is no configured service for this request")
	}
	req, err := http.NewRequestWithContext(ctx, method, base+path, body)
	if err != nil {
		return nil, err
	}
	if method == http.MethodPost && strings.HasSuffix(path, "/play") {
		req.Header.Set("X-Kiao-Container-Profiles", "1")
		req.Header.Set("X-Kiao-Container-Agents", "1")
		req.Header.Set("X-Kiao-Script-Working-Folder", "1")
		req.Header.Set("X-Kiao-Script-Types", "1")
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if actor != "" {
		req.Header.Set("X-Kiao-Actor", actor)
	}
	resp, err := s.Client.Do(req)
	if err != nil {
		var requestErr *url.Error
		if errors.As(err, &requestErr) {
			err = requestErr.Err
		}
		// A service that cannot be reached is reported as one, not as a missing board: a run told
		// "no such flow node" would give up on a flow node that is perfectly well there.
		return nil, &httpkit.HTTPError{
			Status: http.StatusServiceUnavailable,
			Msg:    serviceName + " could not be reached: " + err.Error(),
		}
	}
	defer resp.Body.Close()
	limit := int64(MaxBoardBytes)
	if strings.Contains(path, "/packages/") {
		limit = 96 << 20
	}
	answer, readErr := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if int64(len(answer)) > limit {
		return nil, fmt.Errorf("%s response exceeds its delivery limit", serviceName)
	}
	if resp.StatusCode >= 300 {
		// The status is carried through rather than flattened. The runner acts on two of them: a 409
		// is another run holding the flow node, which ends a chain politely, and a 404 is a flow node somebody
		// deleted while the turn ran, which ends it too. Anything else is a failure worth saying.
		return nil, &httpkit.HTTPError{Status: resp.StatusCode, Msg: upstreamErrorMessage(answer, serviceName, resp.Status)}
	}
	if readErr != nil {
		return nil, fmt.Errorf("could not read the %s response: %w", serviceName, readErr)
	}
	return answer, nil
}

// upstreamErrorMessage preserves the service's error text for Dashboard and falls back to its HTTP status.
func upstreamErrorMessage(body []byte, serviceName, status string) string {
	var out struct {
		Error string `json:"error"`
	}
	if err := json.Unmarshal(body, &out); err == nil && strings.TrimSpace(out.Error) != "" {
		return out.Error
	}
	return serviceName + " returned " + status
}

func (s *HybridflowStore) FlowNodeBoard(ctx context.Context, id string) (string, error) {
	body, err := s.requestContext(ctx, http.MethodGet, "/flow-nodes/"+url.PathEscape(id)+"/board", "", nil)
	if err != nil {
		return "", err
	}
	var board Board
	if err := json.Unmarshal(body, &board); err != nil {
		return "", err
	}
	if board.ID == "" || board.Archived {
		return "", errors.New("the start event's board is unavailable")
	}
	return board.ID, nil
}

func (s *HybridflowStore) Schema(id string) (json.RawMessage, error) {
	body, err := s.request(http.MethodGet, "/schema-values/"+url.PathEscape(id), "", nil)
	if err != nil {
		return nil, err
	}
	var node FlowNode
	if err := json.Unmarshal(body, &node); err != nil {
		return nil, err
	}
	if node.Archived || node.Type != flowNodeTypeValue || node.ValueType != "json-schema" {
		return nil, fmt.Errorf("output type does not name a JSON Schema value")
	}
	return node.Value, nil
}
