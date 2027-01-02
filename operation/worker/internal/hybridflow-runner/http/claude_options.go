package runnerhttp

import (
	"kiao/worker/internal/core/http"
	harnessapi "kiao/worker/internal/hybridflow-runner/harnesses"
	"net/http"
)

// HandleOptions serves GET /hybridflow-runner/options.
// Offered harnesses without HarnessOptions remain listed with empty choices for client fallback.
// Unavailable or disabled harnesses are omitted; a host may offer no harnesses.
func (s *Service) HandleOptions(w http.ResponseWriter, _ *http.Request) {
	payload := harnessapi.HarnessOptionsDto{
		Harnesses:        []harnessapi.HarnessOptionsEntry{},
		EnabledHarnesses: s.harnesses.EnabledOptions(),
	}
	for index, entry := range s.harnesses.Offered() {
		offered := harnessapi.HarnessOptionsEntry{Value: entry.Name, Label: entry.Label}
		if options, ok := entry.Harness.(harnessapi.HarnessOptions); ok {
			own := options.Options()
			offered.Profiles, offered.DefaultProfileID, offered.Capabilities = own.Profiles, own.DefaultProfileID, own.Capabilities
			offered.Models, offered.Efforts, offered.PermissionModes =
				own.Models, own.Efforts, own.PermissionModes
			if entry.Name != harnessapi.HarnessPi {
				config, err := s.harnesses.ModelConfiguration(entry, own)
				if err != nil {
					harnessapi.LogClaudeWS.Warn("could not read harness model preferences", "harness", entry.Name, "error", err)
				}
				offered.ActiveModels, offered.DefaultModel = config.ActiveModels, config.DefaultModel
			}
			if effort := harnessapi.DefaultEffortFor(entry, own, offered.DefaultModel); harnessapi.HasHarnessOption(offered.Efforts, effort) {
				offered.DefaultEffort = effort
			}
		}
		_, offered.SupportsUsage = entry.Harness.(harnessapi.HarnessUsage)
		offered.Login = harnessapi.LoginOfferFor(entry.Harness)
		if index == 0 {
			payload.DefaultHarness = entry.Name
			payload.Models, payload.Efforts, payload.PermissionModes =
				offered.Models, offered.Efforts, offered.PermissionModes
			payload.DefaultModel, payload.DefaultEffort = offered.DefaultModel, offered.DefaultEffort
		}
		payload.Harnesses = append(payload.Harnesses, offered)
	}
	httpkit.WriteJSON(w, http.StatusOK, payload)
}
