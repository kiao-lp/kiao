package toolboxhttp

import (
	"kiao/worker/internal/core/http"
)

// Routes exposes machine inventory, release checks and toolbox jobs.
func (s *Handler) Routes() []httpkit.Route {
	return []httpkit.Route{
		{Pattern: "GET /toolbox", Handler: s.HandleGetToolbox},
		{Pattern: "GET /toolbox/updates", Handler: s.HandleCheckUpdates},
		{Pattern: "POST /toolbox/update/{id}", Handler: s.HandleUpdate},
		{Pattern: "POST /toolbox/install", Handler: s.HandleInstall},
		{Pattern: "POST /toolbox/uninstall", Handler: s.HandleUninstall},
		{Pattern: "POST /toolbox/registration", Handler: s.HandleSetRegistration},
		{Pattern: "GET /toolbox/jobs/{id}", Handler: s.HandleGetJob},
	}
}
