package boards

import (
	"errors"
	"path/filepath"
	"strings"

	"kiao/worker/internal/core/containerexec"
	"kiao/worker/internal/core/equipment"
)

// Resolve the publication against the image PATH and read-only deployment.
// Host command discovery, environment expansion and MCP probes belong to host turns.
func (p *PreparedAgentPackage) ContainerMCP() ([]equipment.MCPServer, []equipment.MCPDiagnostic) {
	isolated := PreparedAgentPackage{Root: p.Root}
	isolated.bindMCP("/tmp/kiao-mcp", func(s *equipment.MCPServer) error {
		if (s.Type != "" && s.Type != equipment.MCPStdio) || s.URL != "" || s.Command == "" {
			return errors.New("container profiles run stdio MCP tools from the image or agent package")
		}
		s.Type = equipment.MCPStdio
		if resource, ok := strings.CutPrefix(s.Command, "kiao-mcp-"); ok {
			runtime, err := installedPackageRuntime(p.Root, "mcp-"+resource)
			if err != nil {
				return err
			}
			rel, err := filepath.Rel(p.Root, runtime)
			if err != nil {
				return err
			}
			s.Command, s.Args = "node", []string{filepath.Join(containerexec.AgentPackageDir, rel)}
			if s.Env == nil {
				s.Env = map[string]string{}
			}
			s.Env["WORKER_URL"] = "${WORKER_URL}"
			s.Env["KIAO_MCP_ACCESS_TOKEN"] = "${KIAO_MCP_ACCESS_TOKEN}"
		}
		return nil
	})
	return isolated.Servers, isolated.MCPDiagnostics
}
