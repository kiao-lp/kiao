---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Build, run and code map

← [worker](README.md)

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

The [verification procedure](/agentic-resources/agent-kiao-developer/.apm/skills/verify/SKILL.md) describes the throwaway
Dashboard + worker stack. Run browser tests through
[e2e/bin/run-tests.sh](/e2e/bin/run-tests.sh), selecting the affected specs.
The live Muse handshake test also needs a compatible installed Muse host and filesystem.
Muse driver tests and its scripted MSP host live in `harnesses/muse`; its
[driver design](muse-driver.md) maps responsibilities, state owners and concurrency checks.

The [Mistral Vibe tests](../internal/hybridflow-runner/harnesses/vibe) use a Python 3
fixture for browser sign-in, token renewal, quota and ACP. From `operation/worker/`, run
`go test -race ./internal/hybridflow-runner/harnesses/vibe`.
With `vibe-app-server` and `vibe-acp` on PATH, add `KIAO_TEST_VIBE=1` to compare the
**default model’s reasoning levels** with the installed CLI. This opens a synthetic OIDC
session without sending a prompt to Mistral. The same
test checks MCP tool discovery, one approved edit, resume and fork against a loopback
model without a Mistral account. From `e2e/`, run
`E2E_VIBE=1 E2E_SHARDS=1 bin/run-tests.sh tests/dashboard/vibe-harness.spec.ts` to check
browser sign-in, testing and clearing the saved session, agent selection, manual approvals
and subsequent messages with the fixture.

## Entry point and composition

`main.go` calls `app.Run`. [app](../internal/app) owns process commands, startup,
configuration validation, state adoption, the process lock, the root HTTP server and shutdown.
Its [server](../internal/app/server.go) mounts the shared authentication middleware and `/healthz`.

The `files`, `hybridflow-runner` and `toolbox` roots expose small `Start`, `Config` and
`Service` façades. Their subpackages own the implementation. `core` is a namespace of shared
packages, not a package that imports all the service's responsibilities.

## Shared packages

All paths in this and the following tables are relative to `internal/`.

| Package | Owns |
| --- | --- |
| `core/access` | JWT validation, the `files_user` requirement, identities and per-turn callback tokens. |
| `core/filesystem` | Bounded storage paths, filesystem operations, atomic writes, state directories and locks. |
| `core/http` | Route declarations, middleware, response writers and HTTP error classification. |
| `core/errors` | Transport-independent caller-error markers and client-visible messages. |
| `core/config` | Shared deployment settings and environment readers. |
| `core/logging` | Structured logging, sinks and request correlation. |
| `core/process` | External commands and Linux descendant supervision. |
| `core/equipment` | MCP server declarations and harness installation records exchanged between services. |
| `core/ids` | Shared identifier generation. |

## Document store

| Package | Owns |
| --- | --- |
| `files/content` | Browsing, mutations, companions, staging, ZIP files and deduplication. |
| `files/search` | Query parsing, document extractors, index generation and reindexing. |
| `files/refactor` | Link updates after moves and deletions, including batch reports. |
| `files/scope` | `.kiao-files` parsing, inherited exclusions and bounded walks. |
| `files/migrations` | Script execution, checksums, locks and named source ledgers. |
| `files/git` | Git operations and their result models. |
| `files/actions` | Manifest validation, applicability and provider calls. |
| `files/media` | ffmpeg jobs, codecs, progress and segment output. |
| `files/configuration` | Settings, migration source declarations, configuration document names and delivered defaults. |
| `files/http` | REST handlers, route registration and service assembly. |

`content.FileService` uses `search.Searcher`; search has no dependency on file mutations.
The configuration package holds migration source metadata without executing scripts.
Import-gate JSON and PDF themes stay beside their synchronization code, under
`files/configuration/importgate` and `files/configuration/pdfthemes`.

## Hybridflow runner

| Package | Owns |
| --- | --- |
| `hybridflow-runner/harnesses` | Driver contracts, capabilities, harness selection and shared event/profile models. |
| `harnesses/{claude,codex,muse,pi,vibe}` | Drivers for each harness's execution protocol, options, credentials and quota. |
| `harnesses/login` | The parked device-login process shared by Codex and Muse. |
| `harnesses/faults` | Turn refusals, failure classification and quota reset interpretation. |
| `harnesses/prompt` | Shared prompt instructions and commands. |
| `harnesses/protocol` | Shared protocol value conversion, text bounds and timestamp formatting. |
| `hybridflow-runner/config` | Runner settings, working directory resolution, permission modes and bundled MCP declarations. |
| `hybridflow-runner/conversations` | Metadata, transcripts, forks, attachments and response models. |
| `conversations/trace` | Bounded, credential-scrubbed process traces and execution metadata. |
| `hybridflow-runner/turns` | `Engine`, live `Turn` state, reservations, permissions, questions and event application. |
| `turns/events` | Connection contracts, subscriptions and event routing under the engine's shared mutex. |
| `hybridflow-runner/playback` | Board execution, retries, schedules, gateways, shutdown and run logs. |
| `playback/state` | Run snapshots shared with execution and transport. |
| `hybridflow-runner/boards` | Board/agent/runner models, the upstream HTTP client, spool and heartbeats. |
| `hybridflow-runner/skills` | Retirement of legacy managed skill copies. |
| `hybridflow-runner/assembly` | Concrete driver registration and engine construction. |
| `hybridflow-runner/http` | REST, WebSocket upgrade, framing, heartbeat and service assembly. |

The `harnesses/...`, `conversations/trace`, `turns/events` and `playback/state` shorthand rows
are relative to `hybridflow-runner/`.

`turns.Engine` receives a harness registry; it imports neither concrete drivers nor WebSocket.
`playback.TurnExecutor` is the execution port; `turns.RunObserver` carries run snapshots and
turn-stop notifications in the opposite direction. Assembly wires both.
Within playback, `chain_runner.go` owns lifecycle requests and registry membership,
`chain_state.go` owns shared state transitions and `chain_run.go` keeps the execution loop
and its local cursor. Flow node execution, successor rules, gateways, retries, conversations and
board operations have separate files. [Playing a board](playing-board.md) maps their
responsibilities and synchronization rules.
The Pi bridge, qualification script and protocol fixtures live in `harnesses/pi/`.

## Toolbox

| Package | Owns |
| --- | --- |
| `toolbox/catalog` | The embedded `pub.json`, component definitions, recipes and dependency closure. |
| `toolbox/config` | Prefix paths, platform detection and installation environment. |
| `toolbox/inventory` | The persisted installation ledger and registration state. |
| `toolbox/install` | Installation lifecycle, jobs and channel recipes in separate source files. |
| `toolbox/mcp` | MCP resolution, initialization probes and runtime detection. |
| `toolbox/faults` | Toolbox caller-error sentinels. |
| `toolbox/http` | Toolbox routes and handlers. |
| `toolbox/cli` | Build-time preinstallation command parsing. |

Pi installation manifests and the Node compatibility check stay in `toolbox/install/pi/`.
The image and executable scripts stage the catalogue from `toolbox/catalog/pub.json`.

## Tests and dependencies

Unit tests sit beside their owning package. HTTP and cross-component scenarios live in each
family's `http` tests; their local fixtures construct the same concrete components used in production.
Codex and Pi test binaries dispatch the private supervisor mode before the Go test runner.

Playback's local tests cover simultaneous parallel gateway claims and AI completion rules, including
interruption with invalid structured output. The runner's HTTP scenarios exercise complete
chains with fixture CLIs, plus reactivation while the previous loop is still finishing and
independent runs during a blocked board write. Run both with the race detector:

```bash
go test -race ./internal/hybridflow-runner/playback/ ./internal/hybridflow-runner/http/
```

[packages_test.go](../internal/app/packages_test.go) checks production imports: shared code
cannot depend on service families, service families cannot import one another, search cannot
import mutations, and turn execution cannot import HTTP, WebSocket or concrete drivers.
The compiler also checks that the package graph stays acyclic.

Adding an endpoint: [endpoint implementation guide](adding-an-endpoint.md).
The contracts remain in [worker protocol](../../../docs/solution-design/protocol.md) and
[reference/kiao-worker](/reference/kiao-worker/).
