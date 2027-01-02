---
document:
  status: APPROVED
  role: PRIMARY_SOURCE
---

# worker wire protocol

The contract between `exchange/dashboard` (and any other client) and this service.

The [shared TypeScript client](/reference/kiao-worker/src/) defines the wire types.
Keep the Go models beside their owning capabilities and in agreement with the client.

**Preserve HTTP compatibility:** add endpoints and fields without renaming or removing existing
ones. The [endpoint guide](#changing-an-endpoint) describes the implementation checks.
The WebSocket uses `hello.protocolVersion`; the [socket versioning rule](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/socket-frames.md)
requires a client with a mismatched version to stop and request a reload.

**The wire is harness-neutral.** Use the `harness` field to select model and permission
options while keeping the same message shapes across drivers.

Runner HTTP endpoints under `/hybridflow-runner/…` also accept `/harnesses/…` and `/claude/…`
as compatibility aliases, with the same handlers and payloads. The socket accepts
`/ws/hybridflow-runner`, `/ws/harness` and `/ws/claude`; every path uses the same protocol version.

## Path prefixes

Use `/api/files/…` for HTTP and `/api/ws/…` for WebSocket connections. The proxy
forwards these to `/…` and `/ws/…` respectively. For example, request usage at
`/api/files/hybridflow-runner/usage`. The shorter `/api/hybridflow-runner/…` prefix
works only with the [Vite proxy](/exchange/dashboard/vite.config.ts).
[Production routing](/bin/docker/kiao-image/kiao.conf.template)

## Requests and authorization

All JSON responses are `application/json`; `/git/original` and `/git/working` return
`text/plain`. Authentication is a bearer token (header, or `?access_token=` for the socket).

Each installation serves one owner. All applications use the owner's account with the
`files_user` realm role for protected routes in worker and hybridflow-store. Assign the role
explicitly and keep public registration disabled. JWT checks validate signature, issuer and
expiry before the role. Missing or invalid credentials get `401`. A valid human JWT lacking
`files_user`, including one with only `files_reader`, gets `403`.

Worker issues a callback token per turn. It carries the caller identity, is validated by the
turn registry and is revoked at completion. The current turn's registrations determine the MCP
set given to its harness.

The configured working directory identifies task scope. Enforce filesystem bounds,
state-directory protection and harness permissions at their respective boundaries.
`GET /healthz` is an unauthenticated liveness probe.

## Credential Store

Use the [credential types](/reference/kiao-worker/src/credential-types.ts)
and [client](/reference/kiao-worker/src/client.ts) for catalogue reads, partial
updates, tests and clearing an entry. Successful changes return the updated
entry. Validation failures return HTTP 400. The worker also stores completed
harness sign-ins in the matching entry. See [worker configuration](/operation/worker/docs/configuration.md)
for storage and migration.

## Changing an endpoint

Use the shared TypeScript types and verify every affected client against the Go response shape. Worker implementation guidance is in [adding an endpoint](/operation/worker/docs/adding-an-endpoint.md).

The shared TypeScript `WorkerClient` exposes the worker's HTTP methods. The DCMS
implementation covers files, configuration documents, Git, file actions and media.
[DCMS client](/reference/kiao-worker/src/dcms-client.ts) · [WorkerClient](/reference/kiao-worker/src/client.ts)

## Topics

### [Files](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/files.md)
Read when: working with file, folder, or disk endpoints.
Use the [file routes](/operation/worker/internal/files/http/routes.go) and
[client types](/reference/kiao-worker/src/types.ts) alongside the rules for conditional
writes, deletion, copying, link repair and deduplication.
For `POST /zip?path=<folder>` and the returned archive path, see [uploads and archives](../../operation/worker/docs/endpoints.md#uploads-and-archives).

### [Document indexes and search](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/search-indexes.md)
Read when: touching document conversion, reindexing, or search.
How binary documents become searchable siblings, when an index is written or left alone, how to reindex a path, and the query language search understands.

### [Staging and the import gate](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/staging-import.md)
Read when: working on uploads, review flows, or sensitive-data rules.
Uploading into a hidden staging area, reviewing and importing from it, and the seeded import-gate rules Dashboard runs in the browser over every imported text.

<a id="config-documents-and-git"></a>
### [Config documents](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/config-documents.md)
Read when: persisting UI state, changing plugins or switching runners.
The four JSON documents, allowed names, validation and save effects.

### [Git](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/git.md)
Read when: working on version control.
Status, staging, commit, push, pull, consolidation and Git result semantics.
See [staged file contents](../../operation/worker/docs/endpoints.md#git) for `GET /git/index`.

<a id="file-actions-media-and-the-toolbox"></a>
### [File actions](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/file-actions.md)
Read when: adding a file action or integrating a provider.
Descriptors, applicability, provider routing and operation results.

### [Media](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/media.md)
Read when: saving video segments or handling encoding jobs.
Segment validation, ffmpeg requirements, output files and job polling.

### [The toolbox](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-environment-equipment-development/references/toolbox.md)
Read when: managing installs, harness availability or MCP servers.
Inventory, registration and asynchronous install and uninstall jobs.
[Component release checks and update jobs](../../operation/worker/docs/toolbox.md).

<a id="agents"></a>
### [Agents and harnesses](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/harnesses.md)
Read when: working on the harness dropdown, quota display, model lists, or sign-in.
Discover enabled harnesses, installed models and capabilities, read quota windows and sign in from the panel.
The [harness retry endpoint](../../operation/worker/docs/endpoints.md#hybridflow) reads and saves the
[stalled turn policy](../../operation/worker/docs/quiet-turns.md) for one harness.

### [Harness attachments and conversations](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/conversations.md)
Read when: working on chats, attachments, or session branching.
Attaching files to a turn, and conversations: the durable thread a turn belongs to, its fixed folder and harness, patchable defaults, archiving, and forking with or without the session.
The [conversation registry](../../operation/worker/docs/conversations.md) describes direct board links
with `linkToBoard`, task links, the fork request’s optional `effort` and `task` fields and recovery.

### [Playing a board](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/chain-runs.md)
Starting runs without a browser, coordinating board updates, handling quota and retries,
selecting execution profiles and recovering script logs and terminal sessions.

### [Board store requests](/operation/hybridflow-store/docs/README.md)

Worker forwards board, flow node and workflow requests under `/hybridflow-runner` to the
configured store. The store document defines their payloads and responses.

### [Socket frames](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/socket-frames.md)
Read when: opening the socket, routing frames, or resyncing after reconnect.
Use the [message types](/reference/kiao-worker/src/harness-types.ts) for fields.
The frame contract defines routing, replay, event ordering and subscription lifetimes.

### [Turn replies and refusals](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/turn-replies.md)
Read when: rendering replies, background work, or handling refusals.
Reply block order, historical delegation records, thinking blocks and how clients handle refusals.

<a id="manual-live"></a>
<a id="between"></a>
<a id="questions"></a>
<a id="withdrawing-bypass"></a>
### [Driving a turn](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/turn-control.md)
Read when: answering permission cards, interrupting turns, or changing modes.
Driving a turn: permission relay with manual and manual-live, saying something mid-turn, asking the user questions, withdrawing bypass, and the turn lifecycle from spawn to sweep.

### [Pi execution profiles](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/pi.md)
Profiles, secrets, model capabilities, native sessions, deferred messages and Pi settlement.
