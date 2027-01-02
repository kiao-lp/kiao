package state

import "encoding/json"

// A delegation covers consecutive steps on one worker. The receiver reads the
// saved board itself. Neither executable code nor credentials travel here.
type Delegation struct {
	ID               string          `json:"id"`
	Runner           string          `json:"runner"`
	Board            string          `json:"board"`
	Name             string          `json:"name"`
	Owner            string          `json:"owner"`
	Profile          string          `json:"profile,omitempty"`
	AfterPredecessor bool            `json:"afterPredecessor,omitempty"`
	Trail            []string        `json:"trail,omitempty"`
	Step             Arrival         `json:"step"`
	Callers          []string        `json:"callers,omitempty"`
	Called           bool            `json:"called,omitempty"`
	Value            json.RawMessage `json:"value,omitempty"`
}

// Captured distinguishes a missing output from reading the predecessor again.
type Arrival struct {
	Node     string          `json:"node"`
	Runner   string          `json:"runner"`
	Captured bool            `json:"captured,omitempty"`
	Input    json.RawMessage `json:"input,omitempty"`
}

type RunnerRequest struct {
	ID        string      `json:"id"`
	Action    string      `json:"action"`
	Start     *Delegation `json:"start,omitempty"`
	LogOffset int         `json:"logOffset,omitempty"`
}

type RunnerMessage struct {
	Ticket string        `json:"ticket"`
	Body   RunnerRequest `json:"body"`
}

// A parallel gateway or recurring Scheduler starts independent runs. The
// origin observes those runs by ID, without submitting another launch.
type DelegatedBranch struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Root      string `json:"root"`
	StartedAt int64  `json:"startedAt"`
}

type RunnerReply struct {
	Branches []DelegatedBranch    `json:"branches,omitempty"`
	Run      *HarnessChainRunDto  `json:"run,omitempty"`
	Error    string               `json:"error,omitempty"`
	Success  bool                 `json:"success,omitempty"`
	Started  bool                 `json:"started,omitempty"`
	Next     *Arrival             `json:"next,omitempty"`
	Trail    []string             `json:"trail,omitempty"`
	Logs     []SystemScriptLogDto `json:"logs,omitempty"`
}
