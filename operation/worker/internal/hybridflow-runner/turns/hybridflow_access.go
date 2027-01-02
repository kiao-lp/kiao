package turns

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"kiao/worker/internal/core/access"
	"kiao/worker/internal/core/equipment"
	"kiao/worker/internal/core/mcp"
	"kiao/worker/internal/hybridflow-runner/boards"
)

const (
	hybridflowMCPName             = "kiao-hybridflow"
	hybridflowStoreStage          = "store"
	hybridflowStoreAttemptTimeout = 3 * time.Second
	hybridflowStoreCheckTimeout   = 2 * hybridflowStoreAttemptTimeout
)

func (h *Engine) checkHybridflow(ctx context.Context, id access.Identity, origin string, servers []equipment.MCPServer,
	diagnostics []equipment.MCPDiagnostic) *equipment.MCPDiagnostic {
	fail := func(stage, message string) *equipment.MCPDiagnostic {
		return &equipment.MCPDiagnostic{Server: hybridflowMCPName, Stage: stage, Message: message}
	}
	for _, diagnostic := range diagnostics {
		if diagnostic.Server == hybridflowMCPName && (!diagnostic.Available || diagnostic.Tools == 0) {
			if diagnostic.Available {
				return fail("tools/list", "The server exposes no tools.")
			}
			return &diagnostic
		}
	}
	index := slices.IndexFunc(servers, func(server equipment.MCPServer) bool { return server.Name == hybridflowMCPName })
	if index < 0 {
		return fail("configuration", "Enable kiao-hybridflow for the selected agent and execution profile.")
	}
	workerURL := "http://127.0.0.1:" + strings.TrimPrefix(h.cfg.Port, ":")
	server := servers[index]
	bound, _ := mcp.BindEnvironment(server, "")
	if server.Type == equipment.MCPHTTP || strings.TrimRight(bound.Env["WORKER_URL"], "/") != workerURL ||
		server.Env["KIAO_MCP_ACCESS_TOKEN"] != equipment.MCPTokenPlaceholder {
		return fail("configuration", "Bind kiao-hybridflow to this worker with its turn token.")
	}

	ctx, cancel := context.WithTimeout(ctx, hybridflowStoreCheckTimeout)
	defer cancel()
	token, err := h.TurnTokens.IssueProbe(id, origin+"-hybridflow-store", hybridflowStoreCheckTimeout)
	if err != nil {
		return fail(hybridflowStoreStage, "A temporary credential could not be issued for the Hybridflow read.")
	}
	defer h.TurnTokens.Revoke(token)
	store := boards.ConfiguredStore(h.cfg)
	for attempt := 1; ; attempt++ {
		attemptCtx, cancelAttempt := context.WithTimeout(ctx, hybridflowStoreAttemptTimeout)
		transient, err := store.CheckAccess(attemptCtx, workerURL, token)
		cancelAttempt()
		if err == nil {
			return nil
		}
		if !transient || attempt == 2 || ctx.Err() != nil {
			return fail(hybridflowStoreStage, fmt.Sprintf("%s Attempts: %d.", err, attempt))
		}
	}
}
