---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Endpoints

← [worker](/operation/worker/README.md) · assumes the index (contract, auth).

Dashboard loads the owner’s Credential Store directly from `GET /credentials`. The worker validates edits and manages the test and sign-in procedures locally. Requests through `/hybridflow-store-api/` and `/agentic-resources-api/` resolve the saved URL and bearer at request time. [Credential Store configuration](configuration.md)

File store: `GET /getFile`, `POST /upload`, `PUT /update`, `DELETE /delete`, `POST /deleteBatch`, `GET /list`,
`GET /listRecursive`, `GET /info`, `POST /createFolder`, `POST /rename`, `POST /moveBatch`, `POST /copyBatch`, `GET /search`,
`GET /diskUsage`, `GET /storeInfo`.

For **multipart uploads**, send the `file` part with a quoted UTF-8 `filename` or
a single UTF-8 `filename*`. Go uses a decodable `filename*` in preference to
`filename`. It ignores numbered fragments such as `filename*0` and `filename*1`.
Without a usable filename, the part is a form field and the upload fails before
writing. [Upload and download tests](../../internal/files/http/handlers_test.go)

For a **folder download**, `GET /getFile` returns a ZIP with a quoted `filename`.
For non-ASCII names the worker sends `filename="archive.zip"` followed by the
UTF-8 `filename*`. The [download client](/reference/kiao-worker/src/client.ts)
prefers an explicit override, then the UTF-8 name, then the quoted name.
It ignores unsafe names and `Content-Disposition` values over 4 KiB, falling
back to the requested path's last component when no name is available.

Documents: `POST /reindex`.

Store hygiene: `GET /fileOptimizations`, `POST /deduplicate`.

`POST /copyBatch` copies whole entries —
a file with its subsidiaries, or a directory with everything under it — server-side, so a client
never walks a tree file by file.

`POST /unzip` extracts an archive into its own folder — the endpoint behind Dashboard's question
after a zip is imported.

`POST /reindex` converts the documents at or under the given paths into their sibling index —
Markdown for a document, CSV for a workbook — which is the same conversion `/search` performs on
its own for anything missing or out of date. Asking for it is what covers the two cases search
does not: doing a whole folder now rather than on the next search, and rewriting an index that is
current but uses a supported suffix other than the converter's output format. Neither overwrites an index a
person wrote. It is the endpoint behind Dashboard's *Rebuild search index* context-menu command.

The [Git contract](../../../../agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/git.md) owns the Source Control endpoints and result semantics.

Hybridflow-runner: `GET /hybridflow-runner/usage`, `GET /hybridflow-runner/options`,
`GET /hybridflow-runner/auth/status`, `POST /hybridflow-runner/auth/login/{start,code,cancel}`,
`GET|POST /hybridflow-runner/conversations`, `GET|PATCH|DELETE /hybridflow-runner/conversations/{id}`,
`POST /hybridflow-runner/conversations/{id}/fork`, `WS /ws/hybridflow-runner`. **Every one of them is also served under the
`/harnesses/…` and `/claude/…` compatibility aliases** — one handler, three names — and the socket answers
on `/ws/harness` and `/ws/claude` as well. HTTP compatibility and socket versioning are documented
in [PROTOCOL.md](/operation/worker/PROTOCOL.md).

`POST /hybridflow-runner/boards/{handle}/workflows/{id}/move` forwards the workflow transfer
to the configured board store. [Hybridflow store API](/operation/hybridflow-store/README.md)

`GET /hybridflow-runner/harness-retry/{harness}` returns `{"retryStalledTurns":false}` until
enabled. `PUT` accepts the same object with a required boolean and returns `204`. An invalid
value returns `400`. Both methods return `404` for an unknown or disabled harness. The worker
stores the choice in `<worker state>/harness-retry/{harness}.json` independently of models
and Pi profiles. [Recovering stalled turns](quiet-turns.md)

The `/hybridflow-runner/conversations` family manages server-owned conversations and their turns.
`GET /hybridflow-runner/task-conversations/{id}` lists a conversation's current tasks for the fork
dialog. It returns an empty array when the worker has no configured board store.
See [Conversation registry](/operation/worker/docs/solution-design/conversations.md).

`GET /hybridflow-runner/container-profiles` lists the worker's profile IDs for the System Script editor.
`POST /hybridflow-runner/terminals` starts an interactive shell in the DCMS root.
`GET /hybridflow-runner/terminals` lists standalone shells and script attempts.
`PATCH /hybridflow-runner/terminals/{id}` renames or archives a terminal. Output and shell
input use the existing runner socket. [Board playback contract](../../../../agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/chain-runs.md)

Other focused contracts:

| Contract | Responsibility |
| --- | --- |
| [Config documents](../../../../agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/config-documents.md) | Dashboard configuration, UI state and runner identity. |
| [File actions](../../../../agentic-resources/agent-kiao-developer/.apm/skills/file-actions/references/contract.md) | Provider-routed operations; see the [DCMS design](/agentic-resources/agent-kiao-developer/.apm/skills/file-actions/references/design.md). |
| [Media](../../../../agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/media.md) | Video-segment saves and encoding jobs. |
| [The toolbox](../../../../agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/toolbox.md) | Machine inventory, installation and turn equipment; see the [worker design](./toolbox.md). |

`GET /getFile` serves a regular file through `http.ServeContent`, so it answers `Range` and
`If-Modified-Since` and carries `Accept-Ranges`, `Content-Length` and `Last-Modified` — a download
over a mobile connection has a total to show progress against and a way to resume. It is sent
`no-cache`, because `Last-Modified` is the one thing a browser needs to invent a freshness lifetime
of its own, and a file edited under an open editor has to be re-read rather than remembered. A
directory path still streams a zip named after the folder.

Operational: `GET /healthz` — unauthenticated liveness probe,
returns `200 {"status":"ok"}`, registered outside the auth/trace chain so it is cheap and never
appears in the audit log. It is reachable in production via the existing `/api/files/healthz`
nginx proxy without extra configuration.

**[PROTOCOL.md](/operation/worker/PROTOCOL.md)** documents the full wire contract — every endpoint, and the
`/ws/hybridflow-runner` message protocol in both directions. The canonical TypeScript types for it live in
`reference/kiao-worker`.
