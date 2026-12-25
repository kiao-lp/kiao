---
document:
  status: APPROVED
  role: PRIMARY_SOURCE
---

# worker wire protocol

The contract between `exchange/dashboard` (and any other client) and this service.

**`reference/kiao-worker` holds the canonical TypeScript types** for this whole contract:
`types.ts` for the file and git DTOs, `harness-types.ts` for the harness DTOs and the WebSocket
protocol. Go request and response models live beside their owning capabilities under
`internal/files`, `internal/hybridflow-runner` and `internal/toolbox`. Socket framing lives in
`internal/hybridflow-runner/http`, with event routing under `internal/hybridflow-runner/turns/events`.
Keep the client types and Go models in agreement when changing the contract.

**Preserve HTTP compatibility:** add endpoints and fields without renaming or removing existing
ones. The [endpoint guide](#changing-an-endpoint) describes the implementation checks.
The WebSocket uses `hello.protocolVersion`; the [socket versioning rule](partitions/conversations/socket-frames.md)
requires a client with a mismatched version to stop and request a reload.

**The wire is harness-neutral.** Claude, Codex, Muse and Pi share the same message
shapes. The `harness` field identifies the tooling that supplies the model and permission options.

Runner HTTP endpoints under `/hybridflow-runner/…` also accept `/harnesses/…` and `/claude/…`
as compatibility aliases, with the same handlers and payloads. The socket accepts
`/ws/hybridflow-runner`, `/ws/harness` and `/ws/claude`; every path uses the same protocol version.

## Path prefixes

Clients reach the service through a proxy that strips a prefix:

| Environment | Client-side URL | Reaches |
|---|---|---|
| prod (`bin/docker/kiao-image/kiao.conf.template`) | `/api/files/…` | `/…` |
| prod | `/api/ws/hybridflow-runner` | `/ws/hybridflow-runner` |
| Vite (`exchange/dashboard/vite.config.ts`) | `/api/files/…` | `/…` |
| Vite | `/api/ws/…` | `/ws/…` |

`/api/hybridflow-runner/…` is rewritten by the Vite proxy but has **no nginx location in prod** —
reach the usage endpoint as `/api/files/hybridflow-runner/usage`, which resolves in both environments.
`WorkerClient.getHarnessUsage()` does exactly that.

The socket has its own proxy location: production accepts `/api/ws/hybridflow-runner` and
the compatibility aliases `/api/ws/harness` and `/api/ws/claude`.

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

`GET /credentials` returns `entries`, `procedures` and named-key `templates`. Each entry describes its fields and reports `hasSecret` and `tested`. The owner can send a partial `{user, url, secret}` to `PUT /credentials/{id}`, clear it with `DELETE /credentials/{id}`, or invoke its test with `POST /credentials/{id}/test`. Successful mutations return the updated entry. Validation failures return HTTP 400. The worker also saves completed harness sign-ins to the matching entry. Worker storage and migration details are in [worker configuration](/operation/worker/docs/configuration.md).

## Changing an endpoint

Use the shared TypeScript types and verify every affected client against the Go response shape. Worker implementation guidance is in [adding an endpoint](/operation/worker/docs/adding-an-endpoint.md).

## Topics

### [Files](/docs/solution-design/partitions/dcms/files.md)
Read when: working with file, folder, or disk endpoints.
Every file and folder call: listing, reading with resume, uploading, moving, copying, deleting with link fixes, and the duplicate and size reports with deduplication.
For `POST /zip?path=<folder>` and the returned archive path, see the [endpoint reference](../../operation/worker/docs/endpoints.md).

### [Document indexes and search](/docs/solution-design/partitions/dcms/search-indexes.md)
Read when: touching document conversion, reindexing, or search.
How binary documents become searchable siblings, when an index is written or left alone, how to reindex a path, and the query language search understands.

### [Staging and the import gate](/docs/solution-design/partitions/dcms/staging-import.md)
Read when: working on uploads, review flows, or sensitive-data rules.
Uploading into a hidden staging area, reviewing and importing from it, and the seeded import-gate rules Dashboard runs in the browser over every imported text.

<a id="config-documents-and-git"></a>
### [Config documents](/docs/solution-design/partitions/dcms/config-documents.md)
Read when: persisting UI state, changing plugins or switching runners.
The four JSON documents, allowed names, validation and save effects.

### [Git](/docs/solution-design/partitions/dcms/git.md)
Read when: working on version control.
Status, staging, commit, push, pull, consolidation and Git result semantics.
The worker's [endpoint reference](../../operation/worker/docs/endpoints.md) also describes `GET /git/index`.

<a id="file-actions-media-and-the-toolbox"></a>
### [File actions](/docs/solution-design/partitions/dcms/file-actions.md)
Read when: adding a file action or integrating a provider.
Descriptors, applicability, provider routing and operation results.

### [Media](/docs/solution-design/partitions/dcms/media.md)
Read when: saving video segments or handling encoding jobs.
Segment validation, ffmpeg requirements, output files and job polling.

### [The toolbox](/docs/solution-design/partitions/environment-equipment/toolbox.md)
Read when: managing installs, harness availability or MCP servers.
Inventory, registration and asynchronous install and uninstall jobs.
[Harness release checks and update jobs](../../operation/worker/docs/toolbox.md).

<a id="agents"></a>
### [Agents and harnesses](/docs/solution-design/partitions/conversations/harnesses.md)
Read when: working on the harness dropdown, quota display, model lists, or sign-in.
Which harness CLIs a deployment offers and what each one can do, the usage windows and options endpoints, and how the host's CLI is signed in from the panel.
The [harness retry endpoint](../../operation/worker/docs/endpoints.md) reads and saves the
[stalled turn policy](../../operation/worker/docs/quiet-turns.md) for one harness.

### [Harness attachments and conversations](/docs/solution-design/partitions/conversations/conversations.md)
Read when: working on chats, attachments, or session branching.
Attaching files to a turn, and conversations: the durable thread a turn belongs to, its fixed folder and harness, patchable defaults, archiving, and forking with or without the session.
The [conversation registry](../../operation/worker/docs/conversations.md) describes direct board links
with `linkToBoard`, task links, the fork request’s optional `effort` and `task` fields and recovery.

### [Playing a board](/docs/solution-design/partitions/hybridflow/chain-runs.md)
Covers chain-run endpoints, board marking, worker container profiles, script logs and the terminal registry for script attempts and standalone shells.
How a board is played without a browser: starting a run on a flow node, what each flow node type does, how usage limits and retries wait, and how answers are filed and marked.

### [Board store requests](/operation/hybridflow-store/docs/README.md)

Worker forwards board, flow node and workflow requests under `/hybridflow-runner` to the
configured store. The store document defines their payloads and responses.

### [Socket frames](/docs/solution-design/partitions/conversations/socket-frames.md)
Read when: opening the socket, routing frames, or resyncing after reconnect.
The tab socket's mechanics: frame classes and routing, every client and server frame, the turn flows with their contractual orderings, and subscriptions that never own a turn.

### [Turn replies and refusals](/docs/solution-design/partitions/conversations/turn-replies.md)
Read when: rendering replies, background work, or handling refusals.
A reply as an ordered block list with delegations beneath it, why thinking blocks are empty, the background roster, and every refusal code a client branches on.

<a id="manual-live"></a>
<a id="between"></a>
<a id="questions"></a>
<a id="withdrawing-bypass"></a>
### [Driving a turn](/docs/solution-design/partitions/conversations/turn-control.md)
Read when: answering permission cards, interrupting turns, or changing modes.
Driving a turn: permission relay with manual and manual-live, saying something mid-turn, asking the user questions, withdrawing bypass, and the turn lifecycle from spawn to sweep.

### [Pi execution profiles](/docs/solution-design/partitions/conversations/pi.md)
Profiles, secrets, model capabilities, native sessions, deferred messages and Pi settlement.
