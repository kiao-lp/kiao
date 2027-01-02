package vibe

import (
	"encoding/json"
	"errors"
	"maps"
	"slices"

	"kiao/worker/internal/core/equipment"
	"kiao/worker/internal/core/mcp"
)

// RenderMCP precedes callback token issuance. Keep placeholders until the ACP
// request is about to go down the private pipe.
func (*Harness) RenderMCP(servers []equipment.MCPServer) (string, error) {
	if len(servers) == 0 {
		return "", nil
	}
	raw, err := json.Marshal(servers)
	return string(raw), err
}

type pair struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

func pairs(values map[string]string) []pair {
	out := make([]pair, 0, len(values))
	for _, k := range slices.Sorted(maps.Keys(values)) {
		out = append(out, pair{k, values[k]})
	}
	return out
}

func mcpServers(config, token string) ([]map[string]any, error) {
	var servers []equipment.MCPServer
	if config != "" && json.Unmarshal([]byte(config), &servers) != nil {
		return nil, errors.New("Invalid Mistral Vibe MCP configuration.")
	}
	out := make([]map[string]any, 0, len(servers))
	for _, spec := range servers {
		server, missing := mcp.BindEnvironment(spec, token)
		if len(missing) > 0 {
			return nil, errors.New("A required MCP environment variable is missing for " + server.Name + ".")
		}
		value := map[string]any{"name": server.Name}
		switch server.Type {
		case equipment.MCPHTTP:
			value["type"], value["url"], value["headers"] = "http", server.URL, pairs(server.Headers)
		case "", equipment.MCPStdio:
			value["command"], value["args"], value["env"] = server.Command, append([]string{}, server.Args...), pairs(server.Env)
		default:
			return nil, errors.New("Unsupported Mistral Vibe MCP transport for " + server.Name + ".")
		}
		out = append(out, value)
	}
	return out, nil
}
