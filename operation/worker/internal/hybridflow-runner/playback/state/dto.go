package state

import "kiao/worker/internal/hybridflow-runner/harnesses/protocol"

type HarnessChainRunDto struct {
	RunnerID    string `json:"runnerId,omitempty"`
	RemoteRunID string `json:"remoteRunId,omitempty"`
	ID          string `json:"id"`
	Name        string `json:"name"`
	// Handle is the requested board address; its wire name remains "path".
	Handle string `json:"path"`
	// BoardID identifies the board across changes to its public address.
	BoardID string `json:"boardId,omitempty"`
	// RootFlowNodeID never moves and is replayed on restart.
	RootFlowNodeID string `json:"rootFlowNodeId"`
	// FlowNodeID is the current node, or the target while the preceding chat is shortened.
	FlowNodeID string `json:"flowNodeId"`
	Chat       string `json:"chat"`
	State      string `json:"state"`
	// CanResumeWithPrompt offers this run's task to the composer in Chat.
	CanResumeWithPrompt bool `json:"canResumeWithPrompt,omitempty"`
	// RetryAt is epoch milliseconds, absent unless waiting. "waiting" retries after twenty minutes;
	// "refreshing" retries when the usage limit resets. StartedAt is also epoch milliseconds.
	RetryAt   int64 `json:"retryAt,omitempty"`
	StartedAt int64 `json:"startedAt"`
	// EndedAt is epoch milliseconds, absent while live. Ended runs remain available for restart.
	EndedAt int64 `json:"endedAt,omitempty"`
	// DocumentAt is the last board write in epoch milliseconds; zero until the first write.
	// Clients must reload to avoid overwriting unseen changes.
	DocumentAt int64 `json:"documentAt,omitempty"`
	// FlowNodes is ordered: played nodes, current node, then upcoming nodes.
	FlowNodes []HarnessChainRunFlowNodeDto `json:"flowNodes,omitempty"`
	// Ending preserves the final notice; absent while live.
	Ending string `json:"ending,omitempty"`
}

type HarnessChainRunFlowNodeDto struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Type  string `json:"type,omitempty"`
	// Status is the board status; empty if the node was removed from the board.
	Status string `json:"status"`
	// Played records this run's progress independently of the board status.
	Played bool `json:"played,omitempty"`
	// Exactly one Current node while live; none after ending.
	Current bool `json:"current,omitempty"`
}

type SystemScriptLogDto struct {
	RunnerID        string `json:"runnerId,omitempty"`
	TerminalID      string `json:"terminalId,omitempty"`
	At              string `json:"at"`
	FlowNode        string `json:"flowNode"`
	Result          string `json:"result"`
	ExitCode        *int   `json:"exitCode,omitempty"`
	Error           string `json:"error,omitempty"`
	Stdout          string `json:"stdout,omitempty"`
	Stderr          string `json:"stderr,omitempty"`
	StdoutTruncated bool   `json:"stdoutTruncated,omitempty"`
	StderrTruncated bool   `json:"stderrTruncated,omitempty"`
}

// HarnessChainRunNoticeDto accompanies the state frame it describes.
type HarnessChainRunNoticeDto struct {
	Code    string                       `json:"code,omitempty"`
	Package *protocol.PublicationPackage `json:"package,omitempty"`
	Level   string                       `json:"level"`
	Text    string                       `json:"text"`
	At      int64                        `json:"at"`
	// ChainRun is the run's name, or empty for a notice without an owning run.
	ChainRun string `json:"chainRun,omitempty"`
}

const NoticeInfo = "info"

const NoticeWarning = "warning"

const NoticeError = "error"

type PlayChainRunRequestDto struct {
	ContainerProfile string `json:"containerProfile,omitempty"`
	// Handle is the board ID or slug, serialized as "path".
	Handle     string `json:"path"`
	FlowNodeID string `json:"flowNodeId"`
	// Empty Name defaults to the start time.
	Name string `json:"name"`
	// AfterPredecessor starts a successor after a Human task is submitted.
	AfterPredecessor bool `json:"afterPredecessor,omitempty"`
	// PredecessorID identifies the arrival when starting an exclusive gateway.
	PredecessorID string `json:"predecessorId,omitempty"`
}

// ChainRunRequestDto identifies a run for stop, resume, restart or forget.
type ChainRunRequestDto struct {
	RunID string `json:"runId"`
	// StartTurn immediately continues a suspended task on resume.
	StartTurn bool `json:"startTurn,omitempty"`
}

// ChainRunsStateDto includes live and retained ended runs, oldest first.
type ChainRunsStateDto struct {
	Runs []*HarnessChainRunDto `json:"runs"`
}

type ChainRunDto struct {
	Run *HarnessChainRunDto `json:"run"`
}
