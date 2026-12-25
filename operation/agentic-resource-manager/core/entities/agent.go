package entities

import (
	"slices"
	"strings"
	"time"
)

// Harness identifies tooling that can run an agent.
type Harness string

const (
	HarnessClaude Harness = "claude"
	HarnessCodex  Harness = "codex"
	HarnessMuse   Harness = "muse"
	HarnessPi     Harness = "pi"
	HarnessVibe   Harness = "vibe"
)

func SupportedHarnesses() []Harness {
	return []Harness{HarnessClaude, HarnessCodex, HarnessMuse, HarnessPi, HarnessVibe}
}

func NormalizeHarnesses(values []Harness) ([]Harness, error) {
	available := SupportedHarnesses()
	seen := make(map[Harness]bool, len(values))
	for _, value := range values {
		harness := Harness(strings.ToLower(strings.TrimSpace(string(value))))
		if !slices.Contains(available, harness) {
			return nil, Invalidf("unsupported harness %q. Choose claude, codex, muse, pi or vibe.", value)
		}
		if seen[harness] {
			return nil, Invalidf("choose each supported harness once")
		}
		seen[harness] = true
	}
	if len(seen) == 0 {
		return nil, Invalidf("choose at least one supported harness")
	}
	result := make([]Harness, 0, len(seen))
	for _, harness := range available {
		if seen[harness] {
			result = append(result, harness)
		}
	}
	return result, nil
}

// Agent defines a managed agent and the harnesses that can run it.
type Agent struct {
	ID           string        `json:"id"`
	Name         string        `json:"name"`
	Harnesses    []Harness     `json:"harnesses"`
	Supersedes   []string      `json:"supersedes,omitempty"`
	Description  string        `json:"description,omitempty"`
	Instructions string        `json:"instructions,omitempty"`
	Project      string        `json:"project,omitempty"`
	Path         string        `json:"path,omitempty"`
	Repository   string        `json:"repository,omitempty"`
	DraftError   string        `json:"draftError,omitempty"`
	CreatedAt    time.Time     `json:"createdAt"`
	UpdatedAt    time.Time     `json:"updatedAt"`
	Revision     int64         `json:"revision"`
	Version      string        `json:"version,omitempty"`
	Published    *AgentVersion `json:"published,omitempty"`

	HasUnpublishedChanges bool `json:"hasUnpublishedChanges"`
}

// AgentRemote describes the incoming Git commits and release tags.
// Problem explains a remote that cannot be read.
type AgentRemote struct {
	HasRemote      bool   `json:"hasRemote"`
	Behind         int    `json:"behind"`
	NewReleaseTags int    `json:"newReleaseTags,omitempty"`
	Problem        string `json:"problem,omitempty"`
}

// AgentVersion describes the source snapshot for a publication or a draft conversation.
type AgentVersion struct {
	HasBrokerManifest *bool `json:"hasBrokerManifest,omitempty"`

	// Preparation state is supplied on catalogue reads and describes the manager's cache.
	PackageCached  bool              `json:"packageCached,omitempty"`
	PackageProblem *PackageProblem   `json:"packageProblem,omitempty"`
	Resources      map[string]string `json:"resources,omitempty"`
	Path           string            `json:"path,omitempty"`
	Repository     string            `json:"repository,omitempty"`
	Commit         string            `json:"commit,omitempty"`
	DraftID        string            `json:"draftId,omitempty"`
	Tag            string            `json:"tag,omitempty"`
	LockDigest     string            `json:"lockDigest,omitempty"`
	AgentID        string            `json:"agentId"`
	Version        string            `json:"version,omitempty"`
	Name           string            `json:"name"`
	Harnesses      []Harness         `json:"harnesses"`
	Supersedes     []string          `json:"supersedes,omitempty"`
	Description    string            `json:"description,omitempty"`
	Instructions   string            `json:"instructions,omitempty"`
	PublishedAt    time.Time         `json:"publishedAt"`
}

func (a Agent) Publish(version string, at time.Time) AgentVersion {
	return AgentVersion{AgentID: a.ID, Version: version, Name: a.Name,
		Harnesses: a.Harnesses, Supersedes: a.Supersedes,
		Description:  a.Description,
		Instructions: a.Instructions, PublishedAt: at}
}

// AgentPatch excludes the stable ID referenced by flow nodes.
type AgentPatch struct {
	Name         *string   `json:"name,omitempty"`
	Harnesses    []Harness `json:"harnesses,omitempty"`
	Description  *string   `json:"description,omitempty"`
	Instructions *string   `json:"instructions,omitempty"`
}

func (p AgentPatch) Empty() bool {
	return p.Name == nil && p.Harnesses == nil && p.Description == nil && p.Instructions == nil
}
