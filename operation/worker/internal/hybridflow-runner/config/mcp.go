package config

import (
	"fmt"
	"kiao/worker/internal/core/equipment"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
)

// mcpEntrypoints maps KIAO_WORKER_MCP_SERVERS names (also used by bundled toolbox recipes)
// to server names and bundle scripts.
var mcpEntrypoints = map[string]struct {
	server string
	script string
}{
	// files_rename repairs links unlike a plain mv; the CLI already has direct file access.
	"files": {server: "kiao-files", script: "index.js"},
	// units and cv require deployment-provided overlays.
	"units":      {server: "kiao-units", script: "units-entry.js"},
	"cv":         {server: "kiao-cv", script: "cv-entry.js"},
	"hybridflow": {server: "kiao-hybridflow", script: "hybridflow-entry.js"},
}

// mcpServerNames preserves order and unknown names so validation can report configuration errors.
func mcpServerNames(csv string) []string {
	var names []string
	seen := map[string]bool{}
	for _, name := range strings.Split(csv, ",") {
		name = strings.TrimSpace(name)
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		names = append(names, name)
	}
	return names
}

// BundledMCPServers describes the staged bundle for the toolbox without coupling the libraries.
// No staged bundle means no available bundled servers.
// The CLI expands ${KIAO_MCP_TURN_TOKEN} from its per-turn environment when launching servers;
// the credential itself must never enter the config file or process arguments.
func BundledMCPServers(cfg *Config) (map[string]equipment.MCPServer, error) {
	if strings.TrimSpace(cfg.MCPPath) == "" {
		return nil, nil
	}
	filesURL := "http://127.0.0.1:" + strings.TrimPrefix(strings.TrimSpace(cfg.Port), ":")

	servers := map[string]equipment.MCPServer{}
	for _, name := range mcpServerNames(cfg.MCPServers) {
		entry, ok := mcpEntrypoints[name]
		if !ok {
			return nil, fmt.Errorf("unknown MCP server %q; known: %s", name, knownMCPServers())
		}
		script := filepath.Join(cfg.MCPPath, "dist", entry.script)
		servers[name] = equipment.MCPServer{
			Name:    entry.server,
			Type:    equipment.MCPStdio,
			Command: cfg.NodeBinary,
			Args:    []string{script},
			Env: map[string]string{
				"WORKER_URL":            filesURL,
				"KIAO_MCP_ACCESS_TOKEN": "${KIAO_MCP_TURN_TOKEN}",
			},
		}
	}
	if len(servers) == 0 {
		return nil, fmt.Errorf("KIAO_WORKER_MCP_PATH is set but KIAO_WORKER_MCP_SERVERS names no server")
	}
	return servers, nil
}

// ConfiguredMCPServers seeds the toolbox ledger from KIAO_WORKER_MCP_SERVERS.
// Once the ledger exists, it is authoritative.
func ConfiguredMCPServers(cfg *Config) []string {
	if strings.TrimSpace(cfg.MCPPath) == "" {
		return nil
	}
	return mcpServerNames(cfg.MCPServers)
}

func knownMCPServers() string {
	names := make([]string, 0, len(mcpEntrypoints))
	for name := range mcpEntrypoints {
		names = append(names, name)
	}
	sort.Strings(names)
	return strings.Join(names, ", ")
}

// BrowserMCP is opt-in for a single prompt, independent of persistent toolbox registrations.
func (cfg *Config) BrowserMCP() (equipment.MCPServer, bool) {
	root := cfg.DashboardMCPPath
	if root == "" {
		root = cfg.MCPPath
	}
	if root == "" || !filepath.IsAbs(root) || cfg.Config == nil {
		return equipment.MCPServer{}, false
	}
	entry := filepath.Join(root, "dist", "dashboard-entry.js")
	info, err := os.Stat(entry)
	if err != nil || !info.Mode().IsRegular() {
		return equipment.MCPServer{}, false
	}
	node, err := exec.LookPath(cfg.NodeBinary)
	if err != nil || !filepath.IsAbs(node) {
		return equipment.MCPServer{}, false
	}
	return equipment.MCPServer{Name: "kiao-dashboard", Type: equipment.MCPStdio, Command: node,
		Args: []string{entry},
		Env: map[string]string{"WORKER_URL": "http://127.0.0.1:" + strings.TrimPrefix(cfg.Port, ":"),
			"KIAO_MCP_ACCESS_TOKEN": equipment.MCPTokenPlaceholder, "KIAO_MCP_LOG": "0"}}, true
}
