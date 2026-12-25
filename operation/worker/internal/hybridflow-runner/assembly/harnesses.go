package assembly

import (
	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	claudecli "kiao/worker/internal/hybridflow-runner/harnesses/claude"
	codexcli "kiao/worker/internal/hybridflow-runner/harnesses/codex"
	musecli "kiao/worker/internal/hybridflow-runner/harnesses/muse"
	picli "kiao/worker/internal/hybridflow-runner/harnesses/pi"
	"kiao/worker/internal/hybridflow-runner/harnesses/vibe"
	"path/filepath"
)

func NewHarnessRegistry(cfg *runnerconfig.Config) *harnessapi.HarnessRegistry {
	profiles := picli.NewPiProfiles(cfg)
	var modelPreferencesDir, retryPreferencesDir string
	if cfg.Config != nil && cfg.StatePath != "" {
		modelPreferencesDir = filepath.Join(cfg.StatePath, "harness-models")
		retryPreferencesDir = filepath.Join(cfg.StatePath, "harness-retry")
	}
	return &harnessapi.HarnessRegistry{Profiles: profiles, ModelPreferencesDir: modelPreferencesDir, RetryPreferencesDir: retryPreferencesDir, Entries: []harnessapi.HarnessEntry{{
		Name:    harnessapi.HarnessClaude,
		Label:   "Claude",
		Harness: claudecli.NewClaudeHarness(cfg),
		Binary:  claudecli.ClaudeBinaryName,
		Allowed: !cfg.ClaudeDisabled,
		Model:   harnessapi.DefaultConversationModel,
		Effort:  harnessapi.DefaultConversationEffort,
	}, {
		Name:    harnessapi.HarnessCodex,
		Label:   "Codex",
		Harness: codexcli.NewCodexHarness(cfg),
		Binary:  codexcli.CodexBinaryName,
		Allowed: !cfg.CodexDisabled,
	}, {
		Name:    harnessapi.HarnessMuse,
		Label:   "Muse",
		Harness: musecli.NewMuseHarness(cfg),
		Binary:  musecli.MuseBinaryName,
		Allowed: !cfg.MuseDisabled,
	}, {
		Name: harnessapi.HarnessPi, Label: "Pi (Harness)", Harness: picli.NewPiHarness(cfg, profiles), Allowed: !cfg.PiDisabled,
	}, {
		Name:    harnessapi.HarnessVibe,
		Label:   "Mistral Vibe",
		Harness: vibe.New(cfg),
		Binary:  vibe.Binary,
		Allowed: !cfg.VibeDisabled,
	}}}
}
