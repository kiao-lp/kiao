---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Endpoints

See the [worker protocol](/docs/solution-design/protocol.md) for authentication, prefixes,
compatibility aliases and client contracts. The route tables list the handlers for
[files](../internal/files/http/routes.go), [Hybridflow](../internal/hybridflow-runner/http/routes.go),
[toolbox](../internal/toolbox/http/routes.go) and [credentials](../internal/core/credentials/http.go).

Dashboard loads the owner’s Credential Store directly from `GET /credentials`. The worker validates edits and manages the test and sign-in procedures locally. Requests through `/hybridflow-store-api/` and `/agentic-resources-api/` resolve the saved URL and bearer at request time. [Credential Store configuration](configuration.md)

## Uploads and archives

See the [file contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/files.md)
for conditional reads, retries, copy semantics and link repair.

For **multipart uploads**, send the `file` part with a quoted UTF-8 `filename` or
a single UTF-8 `filename*`. Go uses a decodable `filename*` in preference to
`filename`. It ignores numbered fragments such as `filename*0` and `filename*1`.
Without a usable filename, the part is a form field and the upload fails before
writing. [Upload and download tests](../internal/files/http/handlers_test.go)

For a **folder download**, `GET /getFile` returns a ZIP with a quoted `filename`.
For non-ASCII names the worker sends `filename="archive.zip"` followed by the
UTF-8 `filename*`. The [download client](/reference/kiao-worker/src/dcms-client.ts)
prefers an explicit override, then the UTF-8 name, then the quoted name.
It ignores unsafe names and `Content-Disposition` values over 4 KiB, falling
back to the requested path's last component when no name is available.

**Create ZIP** sends `POST /zip?path=docs/course`. The worker saves the folder download
beside its source and returns `200` with the actual store path, e.g. `{"path":"docs/course.zip"}`.
It publishes the completed archive under a free name, using the same copy suffixes as
`/copyBatch`. A missing folder returns `404`. The DCMS root, files and protected paths
return `400`. Exhausting the copy names returns `409`.

## Git

See the [Git contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/git.md) for Source Control operations and result semantics.

`GET /git/index` takes a repository-relative `path` and an optional store-relative `folder`
to select the repository. It returns the **staged file contents** as `text/plain` with status
`200`. An untracked file or a staged deletion has no index entry and gives an empty body.

## Hybridflow

`GET /hybridflow-runner/options` advertises Claude’s browser sign-in under `login` with method
`code`. It names the host command when browser sign-in is disabled. A failed
`GET /hybridflow-runner/usage` returns `503` with an `error` string for display.
The `X-Request-Id` header identifies the worker log entry. Claude’s quota response contains
the windows Anthropic reports, cached against the credential used for the probe.
The Claude auth-status response accounts for the CLI’s reported login expiry and the stored
refresh token’s expiry.

`POST /hybridflow-runner/boards/{handle}/workflows/{id}/move` forwards the workflow transfer
to the configured board store. [Hybridflow store API](/operation/hybridflow-store/docs/README.md)

`GET /hybridflow-runner/harness-retry/{harness}` returns `{"retryStalledTurns":false}` until
enabled. `PUT` accepts the same object with a required boolean and returns `204`. An invalid
value returns `400`. Both methods return `404` for an unknown or disabled harness. The worker
stores the choice in `<worker state>/harness-retry/{harness}.json` independently of models
and Pi profiles. [Recovering stalled turns](quiet-turns.md)

The `/hybridflow-runner/conversations` family manages server-owned conversations and their turns.
`GET /hybridflow-runner/task-conversations/{id}` lists a conversation's current tasks for the fork
dialog. It returns an empty array when the worker has no configured board store.
See [Conversation registry](/operation/worker/docs/conversations.md).
