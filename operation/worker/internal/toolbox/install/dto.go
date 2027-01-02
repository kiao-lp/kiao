package install

import "kiao/worker/internal/toolbox/docker"

const (
	StateInstalled    = "installed"    // installed by this service
	StatePresent      = "present"      // installed externally; cannot be removed here
	StateAvailable    = "available"    // installable here
	StateBlocked      = "blocked"      // unmet prerequisite
	StateUnavailable  = "unavailable"  // unsupported platform or architecture
	StateMissing      = "missing"      // installed per ledger, absent on machine
	StateUnresponsive = "unresponsive" // installed, but startup probe failed
)

type ToolboxComponentDto struct {
	ID   string `json:"id"`
	Kind string `json:"kind"`
	// Harness name for CLI runtimes; empty for other components.
	Harness string `json:"harness,omitempty"`
	Title   string `json:"title"`
	Role    string `json:"role"`

	// Resolved platform-specific recipe channel; empty when unavailable.
	Channel string `json:"channel,omitempty"`

	State         string `json:"state"`
	CanInstall    bool   `json:"canInstall"`
	ChecksUpdates bool   `json:"checksUpdates,omitempty"`
	// User-facing explanation, shown verbatim.
	Reason string `json:"reason,omitempty"`
	// Engine readiness is independent of which installation owns the Docker client.
	DockerStatus docker.Status `json:"dockerStatus,omitempty"`
	// The selected runtime's source is independent of toolbox ownership and engine readiness.
	Runtime *ToolboxRuntimeDto `json:"runtime,omitempty"`

	// Full dependency list for install confirmations.
	Requires []string `json:"requires,omitempty"`
	// Dependencies not yet present on the machine.
	MissingRequires []string `json:"missingRequires,omitempty"`

	Version     string `json:"version,omitempty"`
	InstalledAt string `json:"installedAt,omitempty"`

	// Whether the MCP server is registered for turns or the harness is enabled in Extensions and Components.
	// Independent of installation.
	Registered bool `json:"registered"`
	// Tool count and definition bytes added to each turn request.
	Tools     int `json:"tools,omitempty"`
	ToolBytes int `json:"toolBytes,omitempty"`
	// Last probe attempt, successful or failed; absent if never probed.
	ProbedAt string `json:"probedAt,omitempty"`
}

type RuntimeOrigin string

const (
	RuntimeImage    RuntimeOrigin = "image"
	RuntimeToolbox  RuntimeOrigin = "toolbox"
	RuntimeSystem   RuntimeOrigin = "system"
	RuntimeExternal RuntimeOrigin = "external"
	RuntimeRenderer RuntimeOrigin = "renderer"
)

type ToolboxRuntimeDto struct {
	Origin  RuntimeOrigin `json:"origin"`
	Path    string        `json:"path,omitempty"`
	Package string        `json:"package,omitempty"`
}

type ToolboxDto struct {
	// False without an install prefix; the catalogue remains readable.
	Enabled  bool   `json:"enabled"`
	Platform string `json:"platform"`
	Prefix   string `json:"prefix,omitempty"`

	// When true, turns receive only registered servers, excluding ~/.claude.json.
	Strict bool `json:"strict"`

	Components []ToolboxComponentDto `json:"components"`

	// Current or last completed install; at most one.
	Job *ToolboxJobDto `json:"job,omitempty"`
}

// An update check returns entries only for newer releases and unsuccessful checks.
type ToolboxUpdateDto struct {
	Version     string `json:"version,omitempty"`
	CheckFailed bool   `json:"checkFailed,omitempty"`
}

const (
	JobRunning = "running"
	JobDone    = "done"
	JobFailed  = "failed"
)

// ToolboxJobDto is polled; Log grows during install, update or uninstall.
type ToolboxJobDto struct {
	ID    string   `json:"id"`
	Op    string   `json:"op"` // "install" | "update" | "uninstall"
	IDs   []string `json:"ids"`
	State string   `json:"state"`
	Log   string   `json:"log"`
	Error string   `json:"error,omitempty"`

	StartedAt string `json:"startedAt"`
	EndedAt   string `json:"endedAt,omitempty"`
}
