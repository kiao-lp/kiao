package entities

import (
	"crypto/sha256"
	"encoding/hex"
	"io"
	"time"
)

// AgenticResource is one APM project in a delivery or a working tree.
type AgenticResource struct {
	SkillIdentity
	Name             string   `json:"name"`
	Kind             string   `json:"kind"`
	Description      string   `json:"description,omitempty"`
	Path             string   `json:"path,omitempty"`
	Repository       string   `json:"repository,omitempty"`
	Commit           string   `json:"commit,omitempty"`
	Version          string   `json:"version,omitempty"`
	PublishedVersion string   `json:"publishedVersion,omitempty"`
	Dirty            bool     `json:"dirty"`
	Files            []string `json:"files,omitzero"`
	EntryFile        string   `json:"entryFile,omitempty"`
	HasManifest      bool     `json:"hasManifest"`
	InstructionFiles []string `json:"instructionFiles,omitempty"`
	AgentDefinition  string   `json:"agentDefinition,omitempty"`
}

// SkillIdentity describes the authored skill. Name on the surrounding resource identifies its checkout.
type SkillIdentity struct {
	SkillName   string `json:"skillName,omitempty"`
	DisplayName string `json:"displayName,omitempty"`
}

type AgentDependencyKind string

const (
	AgentDependencyAgent AgentDependencyKind = "agent"
	AgentSkill           AgentDependencyKind = "skill"
	AgentMCP             AgentDependencyKind = "mcp"
)

type AgentDependency struct {
	Path string `json:"path,omitempty"`
	SkillIdentity
	Name      string `json:"name"`
	Linked    bool   `json:"linked"`
	Available bool   `json:"available"`
	HasRemote bool   `json:"hasRemote"`
	Local     bool   `json:"local"`
}

type ManagedDependency struct {
	SkillIdentity
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	Editable bool   `json:"editable"`
}

type ResourceFile struct {
	Path     string `json:"path"`
	Content  string `json:"content"`
	Revision string `json:"revision,omitempty"`
	Binary   bool   `json:"binary,omitempty"`
}

const MaxResourceFileBytes = 4 << 20

// FileEntry uses the worker file API's root-relative paths and millisecond timestamps.
type FileEntry struct {
	Path          string `json:"path"`
	IsDirectory   bool   `json:"isDirectory"`
	Size          int64  `json:"size"`
	LastModified  int64  `json:"lastModified"`
	ChildrenCount *int   `json:"childrenCount"`
	Indexed       bool   `json:"indexed"`
	// Package sources have no DCMS companions.
	Companions [0]struct{} `json:"companions"`
}

type OpenFile struct {
	io.ReadSeekCloser
	ModTime time.Time
}

func (f ResourceFile) Versioned() ResourceFile {
	sum := sha256.Sum256([]byte(f.Content))
	f.Revision = hex.EncodeToString(sum[:])
	return f
}

const AgentPackageFormat = "apm-deployment-v1"

type PackageProblem struct {
	Recorded            bool   `json:"recorded,omitempty"`
	Message             string `json:"message"`
	NeedsNewPublication bool   `json:"needsNewPublication,omitempty"`
}

// AgentPackage carries a prepared deployment and its APM lock.
type AgentPackage struct {
	Format  string            `json:"format"`
	Project string            `json:"project"`
	Commit  string            `json:"commit,omitempty"`
	DraftID string            `json:"draftId,omitempty"`
	Files   map[string][]byte `json:"files"`
}

type DraftAgentPackage struct {
	Agent   AgentVersion `json:"agent"`
	Package AgentPackage `json:"package"`
}

type PushConfirmation struct {
	Dependencies []string `json:"dependencies"`
	Token        string   `json:"token"`
}

func (*PushConfirmation) Error() string {
	return "this agent requires Kiao to use its local dependencies"
}
func (*PushConfirmation) Unwrap() error { return ErrConflict }
