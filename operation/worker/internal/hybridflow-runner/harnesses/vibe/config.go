// Package vibe runs a Mistral Vibe ACP server for one Hybridflow turn.
package vibe

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"

	"github.com/BurntSushi/toml"

	runnerconfig "kiao/worker/internal/hybridflow-runner/config"
	api "kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/harnesses/prompt"
)

const Binary = "vibe-acp"

type Harness struct {
	cfg       *runnerconfig.Config
	login     *LoginService
	usage     *UsageService
	catalogue modelCatalogueCache
}

var (
	_ api.Harness             = (*Harness)(nil)
	_ api.HarnessOptions      = (*Harness)(nil)
	_ api.HarnessUsage        = (*Harness)(nil)
	_ api.HarnessUsageRefresh = (*Harness)(nil)
	_ api.HarnessAuth         = (*Harness)(nil)
	_ api.HarnessDeviceLogin  = (*Harness)(nil)
	_ api.HarnessBranching    = (*Harness)(nil)
)

func New(cfg *runnerconfig.Config) *Harness {
	return &Harness{
		cfg:   cfg,
		login: &LoginService{Enabled: cfg != nil && cfg.VibeLoginEnabled, cfg: cfg},
		usage: &UsageService{cfg: cfg},
	}
}

func (h *Harness) Driver() api.HarnessDriver {
	return &driver{cfg: h.cfg, events: make(chan api.HarnessEvent), pending: make(map[string]permission)}
}

func (*Harness) BranchesSessions() bool { return true }

// Model and provider definitions come from the worker account. Workspace trust,
// tools, approval policy and MCP bindings belong to this turn.
func settings() (map[string]any, error) {
	// A typed provider list covers both [[providers]] and inline TOML tables.
	var raw struct {
		ActiveModel        string           `toml:"active_model"`
		Models             any              `toml:"models"`
		Providers          []map[string]any `toml:"providers"`
		AllowedModels      []string         `toml:"allowed_models"`
		EnableModelCatalog *bool            `toml:"enable_model_catalog"`
		EnableBuiltins     *bool            `toml:"enable_builtin_models"`
		EnableAutoApprove  *bool            `toml:"enable_auto_approve"`
	}
	_, err := toml.DecodeFile(filepath.Join(runnerconfig.VibeSourceHome(), "config.toml"), &raw)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, errors.New("Mistral Vibe could not read config.toml. Check the worker's Vibe configuration.")
	}
	out := map[string]any{}
	if raw.ActiveModel != "" {
		out["active_model"] = raw.ActiveModel
	}
	if raw.Models != nil {
		out["models"] = raw.Models
	}
	if raw.AllowedModels != nil {
		out["allowed_models"] = raw.AllowedModels
	}
	if raw.EnableModelCatalog != nil {
		out["enable_model_catalog"] = *raw.EnableModelCatalog
	}
	if raw.EnableBuiltins != nil {
		out["enable_builtin_models"] = *raw.EnableBuiltins
	}
	if raw.EnableAutoApprove != nil {
		out["enable_auto_approve"] = *raw.EnableAutoApprove
	}
	// Vibe uses MISTRAL_API_KEY as the provider identifier for OIDC too.
	// Other providers may run locally without credentials.
	for _, provider := range raw.Providers {
		delete(provider, "api_key")
		delete(provider, "credential_command")
		delete(provider, "extra_headers")
		delete(provider, "env_http_headers")
		if provider["backend"] == "mistral" || provider["name"] == "mistral" && provider["backend"] == nil {
			provider["api_key_env_var"] = "MISTRAL_API_KEY"
		} else {
			provider["api_key_env_var"] = ""
		}
	}
	if raw.Providers != nil {
		out["providers"] = raw.Providers
	}
	return out, nil
}

// ACP can write model choices back to its home. A private home keeps concurrent
// turns independent. Only journals survive, shared so a fork can open its parent.
func stageHome(cfg *runnerconfig.Config, run api.HarnessRun) (*turnHome, error) {
	state := cfg.StatePath
	conf, err := settings()
	if err != nil {
		return nil, err
	}
	if state == "" {
		return nil, errors.New("Mistral Vibe requires a worker state directory.")
	}
	sessions := filepath.Join(state, "vibe", "sessions")
	if err := os.MkdirAll(sessions, 0700); err != nil {
		return nil, err
	}
	conf["session_logging"] = map[string]any{"save_dir": sessions, "generate_titles": false}
	conf["enable_telemetry"] = false
	// The worker has already selected the agent's tools. Do not add the
	// account's cloud connectors or request them for a local model.
	conf["enable_connectors"] = false
	conf["default_approval_policy"] = "ask"
	if run.Model != "" {
		conf["active_model"] = run.Model
	}
	var home *turnHome
	if usesLocalProvider(conf) {
		home, err = emptyHome(cfg)
	} else {
		home, err = newTurnHome(cfg, run.Trace)
	}
	if err != nil {
		return nil, err
	}
	err = writeConfig(home.dir, conf)
	if err == nil {
		briefing := prompt.HarnessBriefingWith(run.DCMSRoot, run.Instructions)
		err = os.WriteFile(filepath.Join(home.dir, "AGENTS.md"), []byte(briefing), 0600)
	}
	if err != nil {
		os.RemoveAll(home.dir)
		return nil, err
	}
	return home, nil
}

func usesLocalProvider(conf map[string]any) bool {
	alias, _ := conf["active_model"].(string)
	name := localModelProvider(conf, alias)
	providers, _ := conf["providers"].([]map[string]any)
	for _, provider := range providers {
		if provider["name"] == name {
			return provider["api_key_env_var"] == ""
		}
	}
	return false
}

func writeConfig(home string, config map[string]any) error {
	var data bytes.Buffer
	if err := toml.NewEncoder(&data).Encode(config); err != nil {
		return errors.New("Could not prepare Mistral Vibe's model configuration.")
	}
	return os.WriteFile(filepath.Join(home, "config.toml"), data.Bytes(), 0600)
}
