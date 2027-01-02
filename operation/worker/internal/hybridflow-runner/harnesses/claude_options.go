package harnesses

import (
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	"strings"
	"time"
)

type HarnessOption struct {
	Value         string          `json:"value"`
	Label         string          `json:"label"`
	Efforts       []HarnessOption `json:"efforts,omitempty"`
	DefaultEffort string          `json:"-"`
}

// harnessOptionsDto is GET /hybridflow-runner/options (see /agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/harnesses.md and harness-types.ts).
// Top-level lists mirror the default harness for older clients; harnesses holds per-harness choices.
// The spawning service owns these lists so UI offers match supported CLI options.
type HarnessOptionsDto struct {
	Profiles         []PiProfileOffer     `json:"profiles,omitempty"`
	DefaultProfileID string               `json:"defaultProfileId,omitempty"`
	Capabilities     *HarnessCapabilities `json:"capabilities,omitempty"`
	Models           []HarnessOption      `json:"models"`
	Efforts          []HarnessOption      `json:"efforts"`
	PermissionModes  []HarnessOption      `json:"permissionModes"`
	// Defaults match conversation creation without explicit options; absent means client fallback.
	DefaultModel  string `json:"defaultModel,omitempty"`
	DefaultEffort string `json:"defaultEffort,omitempty"`
	// The handler always sends an array, including [] when no harness is offered.
	Harnesses        []HarnessOptionsEntry `json:"harnesses"`
	EnabledHarnesses []HarnessOption       `json:"enabledHarnesses"`
	// DefaultHarness identifies the catalogue entry represented by the top-level options.
	DefaultHarness string `json:"defaultHarness,omitempty"`
}

type HarnessOptionsEntry struct {
	SupportsUsage    bool                 `json:"supportsUsage"`
	Profiles         []PiProfileOffer     `json:"profiles,omitempty"`
	DefaultProfileID string               `json:"defaultProfileId,omitempty"`
	Capabilities     *HarnessCapabilities `json:"capabilities,omitempty"`
	Value            string               `json:"value"`
	Label            string               `json:"label"`
	Models           []HarnessOption      `json:"models"`
	ActiveModels     []string             `json:"activeModels,omitempty"`
	Efforts          []HarnessOption      `json:"efforts"`
	PermissionModes  []HarnessOption      `json:"permissionModes"`
	// Defaults match conversation creation and must be offered choices; absent means client fallback.
	DefaultModel  string `json:"defaultModel,omitempty"`
	DefaultEffort string `json:"defaultEffort,omitempty"`
	// Login is absent for harnesses the panel cannot sign in; otherwise it includes host fallback instructions.
	Login *harnessLoginOffer `json:"login,omitempty"`
}

const DeviceLoginMethod = "device"

const ApiKeyLoginMethod = "api-key"

const CodeLoginMethod = "code"

type harnessLoginOffer struct {
	Methods     []string `json:"methods"`
	Enabled     bool     `json:"enabled"`
	HostCommand string   `json:"hostCommand,omitempty"`
}

// loginOfferFor prefers device login when both methods exist. Both share the deployment gate;
// Enabled and HostCommand come from the first method.
func LoginOfferFor(harness Harness) *harnessLoginOffer {
	if code, ok := harness.(HarnessLogin); ok {
		return &harnessLoginOffer{
			Methods:     []string{CodeLoginMethod},
			Enabled:     code.LoginEnabled(),
			HostCommand: "claude auth login",
		}
	}
	var offer *harnessLoginOffer
	if device, ok := harness.(HarnessDeviceLogin); ok {
		offer = &harnessLoginOffer{
			Methods:     []string{DeviceLoginMethod},
			Enabled:     device.DeviceLoginEnabled(),
			HostCommand: device.DeviceLoginHostCommand(),
		}
	}
	if key, ok := harness.(HarnessAPIKeyLogin); ok {
		if offer == nil {
			offer = &harnessLoginOffer{
				Enabled:     key.APIKeyLoginEnabled(),
				HostCommand: key.APIKeyHostCommand(),
			}
		}
		offer.Methods = append(offer.Methods, ApiKeyLoginMethod)
	}
	return offer
}

// Manual and Manual Live relay tool approval requests. Bypass requires deployment opt-in.
var ManualAndBypassPermissionModes = []HarnessOption{
	{Value: runnerconfig.PermissionModeManual, Label: "Manual"},
	{Value: runnerconfig.PermissionModeManualLive, Label: "Manual Live"},
	{Value: runnerconfig.PermissionModeBypass, Label: "Bypass permissions"},
}

// PermissionModesFrom omits bypass from the offered choices when disabled by deployment policy.
func PermissionModesFrom(offered []HarnessOption, bypassEnabled bool) []HarnessOption {
	if bypassEnabled {
		return offered
	}
	modes := make([]HarnessOption, 0, len(offered))
	for _, mode := range offered {
		if mode.Value != runnerconfig.PermissionModeBypass {
			modes = append(modes, mode)
		}
	}
	return modes
}

// defaultEfforts is used when claude --help cannot run or yields no parseable choices.
var DefaultEfforts = []HarnessOption{
	{Value: "low", Label: "Low"},
	{Value: "medium", Label: "Medium"},
	{Value: "high", Label: "High"},
	{Value: "xhigh", Label: "X-High"},
	{Value: "max", Label: "Max"},
}

const OptionsCacheTTL = 10 * time.Minute

// Unlisted efforts use title case, allowing new CLI effort levels without a code change.
var effortLabels = map[string]string{"xhigh": "X-High"}

func EffortLabel(value string) string {
	if label, ok := effortLabels[value]; ok {
		return label
	}
	return titleCase(value)
}

func titleCase(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

func HasHarnessOption(offered []HarnessOption, value string) bool {
	_, ok := FindHarnessOption(offered, value)
	return ok
}

func FindHarnessOption(offered []HarnessOption, value string) (HarnessOption, bool) {
	if value == "" {
		return HarnessOption{}, false
	}
	for _, option := range offered {
		if option.Value == value {
			return option, true
		}
	}
	return HarnessOption{}, false
}
