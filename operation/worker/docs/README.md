---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# worker

[Build, run and code map](build-code-map.md) · [Configuration](configuration.md) · [Topics](#topics)

Worker runs KIAO’s document store, harnesses and machine tooling.
It exposes HTTP endpoints and a WebSocket for Dashboard; the
[`kiao-worker` TypeScript client](/reference/kiao-worker/) defines the shared wire types.
See [the shared protocol](../../../docs/solution-design/protocol.md) for request and response contracts.

Two of its service families are backend halves of functional features that cut across containers.
`internal/files` is the backend half of **DCMS** — *document and content management system* —
the document management feature it forms together with the file-oriented views of
[`exchange/dashboard`](/exchange/dashboard/docs/README.md). `internal/hybridflow-runner` handles
conversations, harness dispatch and the play loop for **hybridflow**, alongside the boards and
conversations UI in Dashboard and the hybridflow-store backend. All are developed, delivered
and deployed as one thing (the `kiao` Docker image, `bin/local-start-kiao.sh`, the installed
`kiao` executable). See
[`docs/architecture/decisions/README.md`](/docs/architecture/decisions/README.md).

The service listens on `SERVER_PORT` and never faces the browser directly: whatever fronts
it — nginx in the image, the launcher in the installed executable — routes `/api/files/` to
the worker's HTTP base path `/` and `/api/ws/…` to `/ws/…` on that port.

## Runtime requirements

The worker is a self-contained static binary. `git` and `node` (for migrations and bundled
MCP servers) are required on the host PATH. Harness CLIs — `claude`, `codex`, `muse`,
`pi`, `vibe-acp` — are optional. The service offers the installed and enabled harnesses.
A host with no harness CLI still serves its document store.

The owner can import, approve and revoke declarative service packages with `worker http-broker`.
The package guide includes the revision format and a local acceptance run. [HTTP broker packages](http-broker.md)

## Authorization

Apply [the shared access contract](/docs/solution-design/protocol.md). `app/server.go` mounts authorization for protected routes. Debug authentication is available for local verification.

## Error taxonomy

**Error taxonomy** (`core/errors/errors.go`, `core/http/errors.go`). Handlers never choose HTTP status codes by hand — they return an
error and call `httpkit.WriteError`, which classifies it via `httpkit.StatusForError`:

| Error | Status |
| --- | --- |
| explicit `*httpkit.HTTPError{Status, Msg}` | that status |
| any `faults.ClientError` — a caller mistake, declared with `faults.Invalid` | 400, with the whole wrapped message |
| `os.ErrNotExist` | 404 |
| anything else | 500 (message hidden as `"internal error"`, cause logged with the request id) |

The socle declares the sentinels shared by both halves (`filesystem.ErrOutsideRoot`,
`filesystem.ErrNotDirectory`, `filesystem.ErrStatePath`, `filesystem.ErrDeleteRoot`); each half declares its own the
same way (`search.ErrBadPattern` and `content.ErrCopyIntoSelf` in `files`, `conversations.ErrBadConversationID` and
`conversations.ErrBadAttachmentID` in `hybridflow-runner`). There is no list here to keep in step with them: classification
is by type, so a new sentinel needs no case anywhere.

Domain code stays HTTP-agnostic by returning the sentinels (wrapped with `%w`); only 5xx causes
are logged, and their detail is never leaked to the client. A 4xx body **is** user-facing copy:
`WorkerClient.search` puts it into `WorkerError.message` and Dashboard shows it on the search
box, so keep those messages short and actionable.

## Topics

A **harness** runs a conversation. The worker supports Claude Code, Codex, Muse, Pi and
[Mistral Vibe](/docs/user-manual/quick-guide/vibe-harness.md). An **agent** defines standing
instructions and supported harnesses. A task selects the agent, harness and model or profile. See [Hybridflow terminology](/docs/architecture/data/hybridflow-concept-catalog.md).

| Design | Read when |
| --- | --- |
| [Adding an endpoint](adding-an-endpoint.md) | Updating routes, client types and tests. |
| [Pi qualification](pi-qualification.md) | Checking a Pi upgrade against the native and container adapters. |
| [Execution packages](execution-packages.md) | Checking installed files, write protection and recovery. |
| [Import rules](../internal/files/configuration/importgate/README.md) and [PDF themes](../internal/files/configuration/pdfthemes/README.md) | Editing the user guides embedded with the configuration defaults. |
| [Components](components.md) | Reviewing package boundaries, execution ports, callbacks or state ownership. |
| [Request lifecycle](request-handling.md) | Changing middleware, logging or shutdown. |
| [Operational state](state.md) | Changing state isolation, persistence, process locking or legacy adoption. |
| [Store scope](/docs/solution-design/partitions/dcms/document-store.md#kiao-files) | Changing `.kiao-files`, automatic-pass exclusions or declaration seeding. |
| [Config documents](../../../docs/solution-design/partitions/dcms/config-documents.md) | Changing allowed state documents, validation or save listeners. |
| [Endpoints](endpoints.md) | Adding or calling an HTTP endpoint. |
| [Conversations and turns](conversations.md) | Working on harnesses, permissions, forks or turn execution. |
| [Turn control protocol](../../../docs/solution-design/partitions/conversations/turn-control.md) | Changing approval channels or Claude's input lifecycle. |
| [Conversation files](conversation-folder.md) | Reviewing persisted metadata, transcripts and turn traces. |
| [Playing a board](playing-board.md) | Changing chain runs, retries, usage limits or board marking. |
| [Muse driver](muse-driver.md) | Changing Muse protocol handling, state ownership, event order or process lifecycle. |
| [Recovering stalled turns](quiet-turns.md) | Configuring retries, measuring silence and limiting recovery to one fork. |
| [File actions](/docs/solution-design/file-actions.md) | Changing manifest routing or provider integration across DCMS. |
| [The toolbox](toolbox.md) | Installing runtimes and MCP servers or selecting turn equipment. |
| [Configuration](configuration.md) | Changing environment variables or migration source configuration. |
| [Build, run and code map](build-code-map.md) | Building, testing or locating a source file's responsibility. |

The [KIAO architecture decision catalogue](/docs/architecture/decisions/README.md) contains
worker and cross-container decisions.
