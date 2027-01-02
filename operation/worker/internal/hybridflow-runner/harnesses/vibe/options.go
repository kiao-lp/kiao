package vibe

import (
	"context"
	"maps"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"

	api "kiao/worker/internal/hybridflow-runner/harnesses"
	"kiao/worker/internal/hybridflow-runner/harnesses/protocol"
)

const (
	modelCatalogueTimeout = 20 * time.Second
	modelCatalogueRetry   = 30 * time.Second
)

type modelCatalogueCache struct {
	mu        sync.Mutex
	config    map[string]any
	revision  uint64
	expiresAt time.Time
	options   api.HarnessOptionsDto
}

type vibeModel struct {
	Alias          string
	Name           string
	DisplayName    string
	Source         string
	Thinking       string
	ThinkingLevels []string
	Requires       *struct{}
	MissingAPIKey  *struct{}
}

type vibeModelConfig struct {
	Models            []vibeModel
	ActiveModel       struct{ Alias string }
	DefaultModelAlias string
}

func (h *Harness) Options() api.HarnessOptionsDto {
	config, err := settings()
	options := api.HarnessOptionsDto{
		PermissionModes: api.PermissionModesFrom(api.ManualAndBypassPermissionModes,
			h.cfg != nil && h.cfg.BypassEnabled && config["enable_auto_approve"] != false),
		Capabilities: &api.HarnessCapabilities{Compact: true, Branch: true, ForkAtMessage: true, ImageInput: true},
	}
	if err != nil || h.cfg == nil {
		return options
	}

	cache := &h.catalogue
	cache.mu.Lock()
	defer cache.mu.Unlock()
	before, err := savedSession(h.cfg)
	if err != nil {
		return options
	}
	if cache.revision == before.revision && time.Now().Before(cache.expiresAt) && reflect.DeepEqual(cache.config, config) {
		return cache.options
	}

	view, expectCatalogue, err := h.readModels(config)
	after, sessionErr := savedSession(h.cfg)
	if sessionErr != nil || !before.matches(after) {
		return options
	}
	ttl := api.OptionsCacheTTL
	if err != nil {
		api.LogClaudeWS.Warn("could not read Mistral Vibe models", "error", err)
		ttl = modelCatalogueRetry
	} else {
		view.apply(config, &options)
		// A cold read can fall back to built-ins while Mistral is unavailable.
		// Retry sooner for a signed-in account so a fallback doesn't hide new models.
		hasCatalogue := slices.ContainsFunc(view.Models, func(model vibeModel) bool {
			return model.Source == "catalog"
		})
		if expectCatalogue && config["enable_model_catalog"] != false && !hasCatalogue {
			ttl = modelCatalogueRetry
		}
	}

	cache.config, cache.revision = config, after.revision
	cache.options, cache.expiresAt = options, time.Now().Add(ttl)
	return options
}

func (h *Harness) readModels(config map[string]any) (vibeModelConfig, bool, error) {
	var result struct{ Config vibeModelConfig }
	home, err := newTurnHome(h.cfg, nil)
	fallback := err != nil
	if fallback {
		// An unavailable account must leave configured local models usable.
		home, err = emptyHome(h.cfg)
		if err != nil {
			return result.Config, false, err
		}
	}
	defer home.close()
	ctx, cancel := context.WithTimeout(context.Background(), modelCatalogueTimeout)
	defer cancel()
	probeConfig := maps.Clone(config)
	probeConfig["enable_telemetry"] = false
	probeConfig["enable_connectors"] = false
	if err := writeConfig(home.dir, probeConfig); err != nil {
		return result.Config, false, err
	}
	server, err := launchAppServer(ctx, home.dir)
	if err != nil {
		return result.Config, false, err
	}
	defer server.close()
	// This is the same read as Vibe's model picker. It doesn't open a session or run a turn.
	err = server.call("config/read", map[string]any{"cwd": home.dir, "refreshModelCatalog": true}, &result)
	return result.Config, fallback || home.before.Secret != "", err
}

func (view vibeModelConfig) apply(config map[string]any, options *api.HarnessOptionsDto) {
	for _, model := range view.Models {
		if strings.TrimSpace(model.Alias) == "" || model.Requires != nil || model.MissingAPIKey != nil ||
			api.HasHarnessOption(options.Models, model.Alias) {
			continue
		}
		option := model.option(config)
		options.Models = append(options.Models, option)
		for _, effort := range option.Efforts {
			if !api.HasHarnessOption(options.Efforts, effort.Value) {
				options.Efforts = append(options.Efforts, effort)
			}
		}
	}
	for _, alias := range []string{view.ActiveModel.Alias, view.DefaultModelAlias} {
		if model, ok := api.FindHarnessOption(options.Models, alias); ok {
			options.DefaultModel, options.DefaultEffort = model.Value, model.DefaultEffort
			return
		}
	}
	if len(options.Models) > 0 {
		model := options.Models[0]
		options.DefaultModel, options.DefaultEffort = model.Value, model.DefaultEffort
	}
}

func (model vibeModel) option(config map[string]any) api.HarnessOption {
	option := api.HarnessOption{
		Value: model.Alias, Label: protocol.OrDefault(model.DisplayName, model.Alias), DefaultEffort: model.Thinking,
	}
	for _, level := range model.ThinkingLevels {
		if strings.TrimSpace(level) == "" || api.HasHarnessOption(option.Efforts, level) {
			continue
		}
		// Vibe may report levels an explicit local Large 4 override adds
		// even though its provider rejects them at inference.
		if model.Source == "local" && model.Name == "mistral-large-4-0" &&
			localModelProvider(config, model.Alias) == "mistral" && level != "low" && level != "medium" && level != "high" {
			continue
		}
		option.Efforts = append(option.Efforts, api.HarnessOption{Value: level, Label: api.EffortLabel(level)})
	}
	if len(option.Efforts) == 0 {
		option.Efforts = []api.HarnessOption{{Value: "default", Label: "Model default"}}
	}
	if !api.HasHarnessOption(option.Efforts, option.DefaultEffort) {
		option.DefaultEffort = option.Efforts[0].Value
	}
	return option
}

func localModelProvider(config map[string]any, alias string) string {
	var spec map[string]any
	switch models := config["models"].(type) {
	case map[string]any:
		spec, _ = models[alias].(map[string]any)
	case []map[string]any:
		for _, model := range models {
			if model["alias"] == alias {
				spec = model
			}
		}
	}
	return protocol.OrDefault(protocol.AsString(spec["provider"]), "mistral")
}
