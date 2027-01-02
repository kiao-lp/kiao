---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# worker

[Build and checks](#build-and-checks) · [Worker guides](#worker-guides)

Worker runs KIAO’s document store, harnesses and machine tooling.
See [container responsibilities](/docs/solution-design/containers.md) for the
division of work with Dashboard and the board store.

Route browser traffic through the [shared proxy paths](/docs/solution-design/protocol.md#path-prefixes).
The [worker protocol](/docs/solution-design/protocol.md) defines compatibility
rules and the [TypeScript client](/reference/kiao-worker/) defines wire types.

## Runtime requirements

The worker is a self-contained static binary. `git` and `node` (for migrations and bundled
MCP servers) are required on the host PATH. A host without a harness CLI still serves
its document store. Offer only installed and enabled harnesses.

The owner can import, approve and revoke declarative service packages with `worker http-broker`.
The package guide includes the revision format and a local acceptance run. [HTTP broker packages](http-broker.md)

## Build and checks

Requires Go 1.27.5+. The module and its entry point are in `operation/worker/`.

```bash
./build.sh                 # static linux/amd64 worker

go build ./...
go vet ./...
go test ./...              # all worker packages
```

For a local change, select the owning package and its affected consumers, for example
`go test ./internal/files/search/ ./internal/files/content/ ./internal/files/http/`.
A package move affecting the whole service warrants the complete worker suite.

The [verification procedure](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-verify/SKILL.md) describes the throwaway
Dashboard + worker stack. Run browser tests through
[e2e/bin/run-tests.sh](/e2e/bin/run-tests.sh), selecting the affected specs.

The [Mistral Vibe tests](../internal/hybridflow-runner/harnesses/vibe) use a Python 3
fixture for browser sign-in, token renewal, quota and ACP. From `operation/worker/`, run
`go test -race ./internal/hybridflow-runner/harnesses/vibe`.
With `vibe-app-server` and `vibe-acp` on PATH, add `KIAO_TEST_VIBE=1` to compare the
**default model’s reasoning levels** with the installed CLI. This opens a synthetic OIDC
session without sending a prompt to Mistral. The same test checks MCP tool discovery, one approved edit, resume and fork against a loopback
model without a Mistral account. From `e2e/`, run
`E2E_VIBE=1 E2E_SHARDS=1 bin/run-tests.sh tests/dashboard/vibe-harness.spec.ts` to check
browser sign-in, testing and clearing the saved session, agent selection, manual approvals
and subsequent messages with the fixture.

Run the playback and HTTP scenarios together with the race detector to check
concurrent claims, reactivation during cleanup and independent board writes.

```bash
go test -race ./internal/hybridflow-runner/playback/ ./internal/hybridflow-runner/http/
```

## Authorization

Apply [the shared access contract](/docs/solution-design/protocol.md). `app/server.go` mounts authorization for protected routes. Debug authentication is available for local verification.

## Error taxonomy

Keep domain errors independent of HTTP. Wrap them with `%w` and use
[`httpkit.WriteError`](../internal/core/http/errors.go) in handlers. Mark a new
caller error with `faults.Invalid` in the owning package. Its type determines
the response, so the shared classifier needs no change.

Dashboard displays 4xx messages directly. Keep them short and actionable.
Log 5xx causes with the request ID and keep their details out of the response.

## Worker guides

- [Components](components.md) : review package boundaries, execution ports, callbacks and state ownership.
- [Configuration](configuration.md) : set environment variables and migration sources.
- [Request lifecycle](request-handling.md) : change middleware, logging or shutdown.
- [Operational state](state.md) : manage state isolation, persistence, process locking and legacy adoption.
- [Endpoints](endpoints.md) : look up HTTP operations.
- [Card tests](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/card-tests.md) — run named examples independently of playback.
- [Adding an endpoint](adding-an-endpoint.md) : update routes, client types and tests.
- [Document store](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/document-store.md) : configure `.kiao-files`, exclusions and declaration seeding.
- [Config documents](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/config-documents.md) : check allowed state documents, validation and save listeners.
- [Import rules](../internal/files/configuration/importgate/README.md) : maintain the guide bundled with import defaults.
- [PDF themes](../internal/files/configuration/pdfthemes/README.md) : maintain the guide bundled with PDF defaults.
- [File actions](/docs/solution-design/file-actions.md) : change manifest routing and provider integration across DCMS.
- [Agents and harnesses](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/harnesses.md) : distinguish the agent, harness, model and profile a task uses.
- [Execution packages](execution-packages.md) : check installed files, write protection and recovery.
- [Conversations and turns](conversations.md) : work with harnesses, permissions, forks and turn execution.
- [Turn control protocol](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/turn-control.md) : change approval channels and Claude's input lifecycle.
- [Conversation files](conversation-folder.md) : inspect metadata, transcripts and turn traces.
- [Playing a board](playing-board.md) : change chain runs, retries, usage limits and board marking.
- [Recovering stalled turns](quiet-turns.md) : configure retries, measure silence and limit recovery to one fork.
- [Pi qualification](pi-qualification.md) : check an upgrade against the native and container adapters.
- [Mistral Vibe](/docs/user-manual/quick-guide/vibe-harness.md) : set up the harness.
- [The toolbox](toolbox.md) : install runtimes and MCP servers and select turn equipment.
