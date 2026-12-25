package harnesses

import (
	"fmt"
	"kiao/worker/internal/hybridflow-runner/harnesses/protocol"
	"os/exec"
	"strings"
)

const HarnessClaude = "claude"

const HarnessCodex = "codex"

const HarnessMuse = "muse"

const HarnessPi = "pi"

const HarnessVibe = "vibe"

type HarnessEntry struct {
	Name    string
	Label   string
	Harness Harness
	// Offer a harness only while its CLI is on PATH.
	Binary string
	// Environment policy is fixed at startup; CLI availability and the panel gate are dynamic.
	Allowed bool
	// Per-harness defaults; empty means use the CLI default. Muse resolves its catalogue on demand.
	Model  string
	Effort string
}

// HarnessGate is checked on each read so panel changes take effect without restart.
// A nil gate permits all harnesses.
type HarnessGate interface {
	HarnessOffered(name string) bool
}

// Keep all known harnesses, including unavailable ones, so existing conversations still render
// and newly installed CLIs become available. The first offered harness is the default.
type HarnessRegistry struct {
	Entries             []HarnessEntry
	Gate                HarnessGate
	Profiles            ProfileManager
	ModelPreferencesDir string
	RetryPreferencesDir string
}

// Test seam for CLI availability; production never reassigns it.
var CLIOnPath = func(binary string) bool {
	_, err := exec.LookPath(binary)
	return err == nil
}

// Recheck CLI and panel availability on each call so install/uninstall changes take effect immediately.
func (r *HarnessRegistry) offers(entry HarnessEntry) bool {
	return r.enabled(entry) && installed(entry)
}

func installed(entry HarnessEntry) bool {
	if available, ok := entry.Harness.(interface{ Available() bool }); ok && !available.Available() {
		return false
	}
	// An empty binary uses driver availability, or denotes a test stub.
	return entry.Binary == "" || CLIOnPath(entry.Binary)
}

func (r *HarnessRegistry) ConfigurableModels() []HarnessEntry {
	var entries []HarnessEntry
	for _, entry := range r.Entries {
		if _, ok := entry.Harness.(HarnessOptions); ok && entry.Name != HarnessPi && r.offers(entry) {
			entries = append(entries, entry)
		}
	}
	return entries
}

// Every harness feature shares the deployment and configuration-panel switches.
// CLI detection stays separate so an enabled harness can be signed in during setup.
func (r *HarnessRegistry) enabled(entry HarnessEntry) bool {
	return entry.Allowed && (r.Gate == nil || r.Gate.HarnessOffered(entry.Name))
}

func (r *HarnessRegistry) IsEnabled(name string) bool {
	if r != nil {
		for _, entry := range r.Entries {
			if entry.Name == name {
				return r.enabled(entry)
			}
		}
	}
	return false
}

// EnabledOptions includes harnesses that can be configured before they are runnable.
func (r *HarnessRegistry) EnabledOptions() []HarnessOption {
	options := []HarnessOption{}
	for _, entry := range r.Entries {
		if r.enabled(entry) {
			options = append(options, HarnessOption{Value: entry.Name, Label: entry.Label})
		}
	}
	return options
}

func (r *HarnessRegistry) Offered() []HarnessEntry {
	if r == nil {
		return nil
	}
	var offered []HarnessEntry
	for _, entry := range r.Entries {
		if r.offers(entry) {
			offered = append(offered, entry)
		}
	}
	return offered
}

// Fall back to Claude when none are offered, matching legacy conversation records.
func (r *HarnessRegistry) DefaultName() string {
	if offered := r.Offered(); len(offered) > 0 {
		return offered[0].Name
	}
	return HarnessClaude
}

// The hello payload may contain no harnesses when no CLI is available.
func (r *HarnessRegistry) Names() []string {
	offered := r.Offered()
	names := make([]string, 0, len(offered))
	for _, entry := range offered {
		names = append(names, entry.Name)
	}
	return names
}

// An empty name selects the default. Reject unavailable names rather than silently
// running a different harness.
func (r *HarnessRegistry) Resolve(name string) (HarnessEntry, bool) {
	offered := r.Offered()
	if len(offered) == 0 {
		return HarnessEntry{}, false
	}
	wanted := strings.TrimSpace(name)
	if wanted == "" {
		return offered[0], true
	}
	for _, entry := range offered {
		if entry.Name == wanted {
			return entry, true
		}
	}
	return HarnessEntry{}, false
}

// These native drivers are installed in the selected image. Probing the worker's
// CLI, account or model catalogue would describe another execution environment.
func ImageHarness(name, profile string) bool {
	return profile != "" && (name == HarnessClaude || name == HarnessPi || name == HarnessMuse || name == HarnessVibe)
}

func (r *HarnessRegistry) ExecutionEntry(name, profile string) (HarnessEntry, bool) {
	if ImageHarness(name, profile) {
		if r != nil {
			for _, entry := range r.Entries {
				if entry.Name == name && r.enabled(entry) {
					return entry, true
				}
			}
		}
		return HarnessEntry{}, false
	}
	return r.Resolve(name)
}

func (r *HarnessRegistry) ExecutionMode(name, mode, profile string) bool {
	if ImageHarness(name, profile) {
		return r.IsEnabled(name) && (mode == "" || HasHarnessOption(ManualAndBypassPermissionModes, mode) || name == HarnessClaude && mode == "auto")
	}
	return r.PublishesMode(name, mode)
}

func (r *HarnessRegistry) Known(name string) bool {
	_, ok := r.Resolve(name)
	return ok
}

// Legacy AI tasks can name a harness directly. Recognize known harnesses even when
// unavailable so the runner can report the missing harness.
func (r *HarnessRegistry) Drives(name string) bool {
	if r == nil {
		return false
	}
	for _, entry := range r.Entries {
		if entry.Name == strings.TrimSpace(name) {
			return true
		}
	}
	return false
}

func (r *HarnessRegistry) Name(asked string) string {
	entry, ok := r.Resolve(asked)
	if !ok {
		return r.DefaultName()
	}
	return entry.Name
}

// Read all entries so unavailable harnesses retain their labels in existing conversations.
func (r *HarnessRegistry) Label(name string) string {
	if r != nil {
		for _, entry := range r.Entries {
			if entry.Name == strings.TrimSpace(name) {
				return entry.Label
			}
		}
	}
	return name
}

func (r *HarnessRegistry) DriverFor(name string) Harness {
	if entry, ok := r.Resolve(name); ok {
		return entry.Harness
	}
	return nil
}

func (r *HarnessRegistry) DefaultsFor(name string) (model, effort string) {
	return r.executionDefaults(name, ExecutionSettings{})
}

func (r *HarnessRegistry) executionDefaults(name string, settings ExecutionSettings) (model, effort string) {
	entry, ok := r.Resolve(name)
	if !ok {
		return DefaultConversationModel, DefaultConversationEffort
	}
	if entry.Name == HarnessPi {
		return entry.Model, entry.Effort
	}
	saved, err := r.readModelPreferences(entry.Name)
	if err != nil {
		LogClaudeWS.Warn("could not read harness model preferences", "harness", entry.Name, "error", err)
	}
	source, ok := entry.Harness.(HarnessOptions)
	if !ok || (entry.Name != HarnessMuse && entry.Name != HarnessVibe && len(saved.ActiveModels) == 0 &&
		!(entry.Name == HarnessCodex && (settings.CaptureDefaults || settings.Model != ""))) {
		return entry.Model, entry.Effort
	}
	options := source.Options()
	model, _ = entryDefaults(entry, options)
	if len(options.Models) > 0 {
		model = effectiveModelPreferences(entry.Name, options.Models, model, saved).DefaultModel
	}
	return model, DefaultEffortFor(entry, options, protocol.OrDefault(settings.Model, model))
}

type ExecutionSettings struct {
	ContainerProfile string
	ProfileID        string
	Model            string
	Effort           string
	CaptureDefaults  bool
}

// Vibe accepts settings outside the model's reasoning levels over ACP and
// fails only when the provider receives the prompt. Check saved choices too.
func (r *HarnessRegistry) ValidateEffort(harness string, settings ExecutionSettings) error {
	if harness != HarnessVibe || settings.ContainerProfile != "" || settings.Effort == "" {
		return nil
	}
	source, ok := r.DriverFor(harness).(HarnessOptions)
	if !ok {
		return nil
	}
	if settings.Model == "" {
		settings.Model, _ = r.DefaultsFor(harness)
	}
	model, ok := FindHarnessOption(source.Options().Models, settings.Model)
	if !ok || len(model.Efforts) == 0 || HasHarnessOption(model.Efforts, settings.Effort) {
		return nil
	}
	var labels []string
	for _, choice := range model.Efforts {
		labels = append(labels, choice.Label)
	}
	return fmt.Errorf("%s does not support the reasoning effort %q. Choose a supported level (%s).",
		model.Label, settings.Effort, strings.Join(labels, ", "))
}

// ResolveExecutionSettings binds an agent's configuration to the harness on this runner.
func (r *HarnessRegistry) ResolveExecutionSettings(harness string, settings ExecutionSettings) (ExecutionSettings, error) {
	if ImageHarness(harness, settings.ContainerProfile) {
		entry, ok := r.ExecutionEntry(harness, settings.ContainerProfile)
		if !ok {
			return ExecutionSettings{}, fmt.Errorf("unavailable image harness %q", harness)
		}
		settings.Model = protocol.OrDefault(settings.Model, entry.Model)
		settings.Effort = protocol.OrDefault(settings.Effort, entry.Effort)
		return settings, nil
	}
	if harness == HarnessPi {
		profile, err := r.Profiles.ResolveProfile(settings.ProfileID, settings.Model, settings.Effort)
		if err != nil {
			return ExecutionSettings{}, err
		}
		return ExecutionSettings{
			ProfileID: profile.Profile.ID,
			Model:     profile.Provider + "/" + profile.ModelID,
			Effort:    profile.Effort,
		}, nil
	}
	if settings.Model == "" || settings.Effort == "" {
		model, effort := r.executionDefaults(harness, settings)
		settings.Model = protocol.OrDefault(settings.Model, model)
		settings.Effort = protocol.OrDefault(settings.Effort, effort)
	}
	if settings.CaptureDefaults && (settings.Model == "" || settings.Effort == "") {
		return ExecutionSettings{}, fmt.Errorf("%s could not resolve the model and effort on this worker", r.Label(harness))
	}
	if err := r.ValidateEffort(harness, settings); err != nil {
		return ExecutionSettings{}, err
	}
	return settings, nil
}

// This is the harness gate; callers check Config.allowsPermissionMode first.
// Missing HarnessOptions imposes no restriction; a published list must include the mode.
func (r *HarnessRegistry) PublishesMode(name, mode string) bool {
	entry, ok := r.Resolve(name)
	if !ok {
		return false
	}
	options, ok := entry.Harness.(HarnessOptions)
	if !ok {
		return true
	}
	for _, offered := range options.Options().PermissionModes {
		if offered.Value == mode {
			return true
		}
	}
	return false
}

// A disabled harness must not be probed, including by a quota-blocked run.
func (r *HarnessRegistry) UsageFor(name string) HarnessUsage {
	if r == nil {
		return nil
	}
	wanted := strings.TrimSpace(name)
	if wanted == "" {
		entry, ok := r.Resolve("")
		if !ok {
			return nil
		}
		wanted = entry.Name
	}
	for _, entry := range r.Entries {
		if entry.Name == wanted && r.enabled(entry) {
			usage, _ := entry.Harness.(HarnessUsage)
			return usage
		}
	}
	return nil
}

// Status remains readable when browser sign-in is disabled.
func (r *HarnessRegistry) AuthFor(name string) HarnessAuth {
	if r != nil {
		for _, entry := range r.Entries {
			if entry.Name == name && r.enabled(entry) {
				auth, _ := entry.Harness.(HarnessAuth)
				return auth
			}
		}
	}
	return nil
}

// Enabled harnesses can be signed in during setup, before their CLI is detected.
func (r *HarnessRegistry) ApiKeyLoginFor(name string) HarnessAPIKeyLogin {
	if r == nil {
		return nil
	}
	wanted := strings.TrimSpace(name)
	for _, entry := range r.Entries {
		if entry.Name == wanted && r.enabled(entry) {
			login, _ := entry.Harness.(HarnessAPIKeyLogin)
			return login
		}
	}
	return nil
}

// Like apiKeyLoginFor, allow setup only while the harness is enabled.
func (r *HarnessRegistry) DeviceLoginFor(name string) HarnessDeviceLogin {
	if r == nil {
		return nil
	}
	wanted := strings.TrimSpace(name)
	for _, entry := range r.Entries {
		if entry.Name == wanted && r.enabled(entry) {
			login, _ := entry.Harness.(HarnessDeviceLogin)
			return login
		}
	}
	return nil
}

// Session branching determines whether a fork carries the session or only the transcript.
func (r *HarnessRegistry) Branches(name string) bool {
	entry, ok := r.Resolve(name)
	if !ok {
		return false
	}
	branching, ok := entry.Harness.(HarnessBranching)
	return ok && branching.BranchesSessions()
}

// Test seam; production never replaces registered drivers.
func (r *HarnessRegistry) Set(name string, harness Harness) {
	if r == nil {
		return
	}
	for i := range r.Entries {
		if r.Entries[i].Name == name {
			r.Entries[i].Harness = harness
			// The stub replaces the CLI; do not require a real installation.
			r.Entries[i].Binary = ""
			return
		}
	}
}

func ModeUnsupportedMessage(label, mode string) string {
	return label + " does not offer the " + mode + " permission mode. " +
		"Choose one it offers, or start a conversation on a harness that has this one."
}
