---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# kiao-mcp

A single package that ships **two MCP (Model Context Protocol) servers** letting an agent turn
manage documents and work through the **worker**. They run in exactly one place — inside a
turn worker itself spawned, in a server deployment or in the kiao image — and are no longer installed on
a developer machine. Splitting the tools across servers keeps each one's tool surface (and the
descriptions loaded into the model's context) focused: a deployment enables the servers it needs.

- **`kiao-files`** (`dist/index.js`) — direct file access + git tools.
- **`kiao-hybridflow`** (`dist/hybridflow-entry.js`) finds, designs, instantiates and runs boards and workflows. The worker authenticates each turn, forwards persisted changes to the store and manages playback on its own machine.

The two share the same worker client, auth and config; `kiao-hybridflow` is a higher-level
domain API layered on the same client, so it still reaches the worker — it simply exposes its
domain tools instead of raw file/git access. Both are given the same per-turn token.

That shared slice is also published, as the `kiao-mcp/shared` subpath, for servers built outside
this package: the runner, the tool-result helpers and the types a domain API is written against.
A server built on it bundles it and is overlaid into this bundle's `dist/` beside the two
above — worker reads the directory, not the package each file came from.

## Batch size and validation

The [shared server](src/server.ts) accepts up to **4,096 elements per tool call**.
The MCP SDK counts every array item and object property under `arguments`, including
nested collections. A string counts once regardless of its length. A `paths` array
alone can hold **4,095 paths** because the property itself counts once.

Above the limit, the SDK returns one error before validating the tool input or
calling worker. Split independent operations into smaller batches. Keep references
to local card keys in the same batch. Within the limit, validation errors retain
the first field paths and indicate any truncation at **2,048 characters**.
This limit applies to validation diagnostics. Tool output and worker errors keep
their original text.

## Tool families

- **Direct file access** (`kiao-files`) — `files_list`, `files_read`, `files_write`, `files_edit`,
  `files_info`, `files_delete`, `files_delete_batch`, `files_rename`, `files_mkdir`, `files_search`,
  plus git tools (`git_status`, `git_stage`, `git_unstage`, `git_revert`, `git_commit`, `git_push`,
  `git_pull`). `files_edit` is a surgical exact-string replacement (server-side
  read–modify–write): the way to make a small change to a large file — `files_write` would force
  the model to re-emit the whole content byte-exact, which is slow and risky above a few KB.
  `files_delete` removes a whole entry — a directory goes with everything under it, and a document
  file takes its `.config.json` sidecar — so emptying a folder by hand is never needed;
  `files_delete_batch` does the same for many paths in one request instead of one round trip each.
- **Boards and execution** (`kiao-hybridflow`). Use `hybridflow_search` to find boards and workflows by description as well as name. `board_get` offers a graph outline. `board_add_cards` accepts local keys for linked batches and can validate a design before writing. Set `assignee` on a Human task with `board_add_cards` or `board_patch_card` to display a name or role on the card. For a `harness-usage` event, supply the whole `harnessUsage` condition with `harness`, `windowMinutes`, `operator` and `percent` used. `board_check_card` exercises the runner's actual context, CEL and output contract.
- **Reuse and placement**. `board_paste(source=…)` duplicates a saved board. `board_copy` and `board_paste(clipboard=…)` exchange complete board JSON with Dashboard. `board_instantiate` discovers variables and optional sections, then creates a board, workflow, chain or selection with remapped links in one transaction. `workflow_copy` and `workflow_paste` also accept Dashboard clipboards. `board_geometry` measures effective card rectangles and previews proposed positions and sizes. `board_layout` uses those dimensions and configurable gaps to arrange lanes or a serpentine chain. It applies positions and optional replacement sizes with per-card revision checks.
- **Operation**. `run_start`, `run_inspect` and `run_control` operate on this worker. `board_submit_human` records a supplied response. Execution provenance, usage, configuration options, agents and runners have dedicated queries. The board change feed supports incremental refresh.

The skill explains operator constraints, nested contexts, templates and run states. Tool schemas specify arguments and results. Store and runner errors retain the underlying reason. [Hybridflow skill](https://github.com/kiao-lp/skill-hybridflow/blob/main/SKILL.md) · [HTTP fallback](https://github.com/kiao-lp/skill-hybridflow/blob/main/references/api-curl.md)

## Hybridflow links

Board listings, board and card search hits, snapshots and individual card reads include
a portable `link` for Markdown. Use `board_get(handle="/hybridflow/boards/release")` or
`board_get_card(id="/hybridflow/boards/release/flow-nodes/2a4ea33a-7f31-4049-b68f-48b7f21c205e")`.
Single-card tools accept a node link as `id` without `handle`. With a bare ID, supply
the board too. Clipboard payloads and HTTP requests keep their own schemas.

## Build

```bash
(cd reference/kiao-worker && npm ci && npm run build)
cd reference/kiao-mcp
npm ci
npm run build      # -> dist/index.js (kiao-files), dist/hybridflow-entry.js
                   #    (kiao-hybridflow), dist/shared.js (the slice servers built
                   #    outside this package import and bundle)
npm test           # vitest unit tests
```

The hybridflow bundle includes the same `kiao-worker/template-lang` engine as Dashboard. The deployment runs the compiled server with Node.

## One deployment

These servers are started by the agent CLI that worker spawns for a turn, and reach that
same worker back on `http://127.0.0.1:<port>`. File rename and delete tools run the store's
link updates; `kiao-hybridflow` provides the board API.

## Authentication

worker **mints a token per turn**, binds it to the user who asked for the turn, accepts it
on its own API, and destroys it when the turn settles — see the
[turn token registry](../../operation/worker/internal/core/access/turntoken.go).
It reaches this process through `KIAO_MCP_ACCESS_TOKEN`, which is why that variable exists and why
nothing else should ever set it.

There is deliberately **nothing else**. The two obvious alternatives both fail here: there is no
browser inside a spawned CLI to complete a PKCE login with, and passing the caller's own Keycloak
access token through would expire mid-turn with no refresh token on this side to recover with. So
no login flow is kept — a server started with neither `KIAO_MCP_ACCESS_TOKEN` nor
`KIAO_MCP_NO_AUTH` **refuses to start**, naming both, rather than sending every request out
unauthenticated and failing one file operation at a time.

`KIAO_MCP_NO_AUTH=1` is for a worker running its `debug` profile, which checks nothing.

## Configuration (environment)

| Variable | Default | Purpose |
| --- | --- | --- |
| `WORKER_URL` | `http://127.0.0.1:8080` | worker base URL. Set per turn to the local loopback address |
| `KIAO_MCP_NO_AUTH` | _(unset)_ | `1`/`true` to skip auth (worker `debug` profile) |
| `KIAO_MCP_ACCESS_TOKEN` | _(unset)_ | the bearer token to send. Set by worker for the turn and by nothing else; it outranks `KIAO_MCP_NO_AUTH`, so the user is named in the service's log even on a `debug` deployment |
| `KIAO_MCP_LOG` | _(unset)_ | `0`/`false` switches the tool-call log off entirely |
| `KIAO_MCP_LOG_DIR` | `<install dir>/logs/kiao-mcp` | where the tool-call log is appended |
| `KIAO_MCP_SLOW_CALL_MS` | `5000` | a call at least this slow is flagged `slow_call` |

Write **IPv4 octets in decimal without leading zeros** in `WORKER_URL` and network rules.
At startup, Node's URL parser normalizes the address for both the HTTP client and the log.
For example, `127.0.0.010` reaches `127.0.0.8`. Use `127.0.0.10` to reach host 10.
An invalid octet such as `08` prevents startup.

`KIAO_MCP_NO_AUTH` or `KIAO_MCP_ACCESS_TOKEN` must be set: with neither, the server refuses to start.

## The tool-call log

Every `tools/call` this process serves is appended to `logs/kiao-mcp/YYYY-MM-DD.jsonl` — one JSON
object per line, a file per day, created on the way to the first write.

**The turn cannot see it.** No tool is added, no description grows, no result changes shape, and
nothing is written to stdout — stdout *is* the JSON-RPC channel of a stdio server. The log is not
in the store either: it goes beside the installed package, not into the working directory, which
for a turn is the store itself, where a file would be a document Dashboard lists and the agent can
read straight back.

```json
{"timestamp":"2026-09-06T11:54:56Z","server":"kiao-files","tool_name":"files_read","request_id":3,
 "duration_ms":0.874,"status":"error","arguments":{"path":42},"input_bytes":15,
 "output_bytes":342,"anomalies":["slow_call"],"error":{"name":"Error","message":"…","stack":"…"}}
```

`status` is `success`, `error`, or `unexpected` — a call that neither failed nor answered properly:
nothing in the content, a shape no client can read, a client that gave up waiting. `anomalies`
carries what is worth grepping for without being a failure: `slow_call`, `large_output`,
`empty_result`, `malformed_result`, `aborted`.

`input_bytes`/`output_bytes` are the wire sizes — what a call costs the turn's context, which is
the question here, since these servers reach worker and nothing that bills tokens. A tool
that ever does call an LLM reports its usage through `recordTokenUsage`, and the record grows
`input_tokens`/`output_tokens`/`total_tokens`.

The [server](src/server.ts) intercepts calls and the [logger](src/logging.ts) writes the records.

- **It wraps `tools/call`, not each tool.** One interception, on `Server.setRequestHandler`, before
  the first `registerTool` installs that handler. A wrapper around each handler would miss the
  calls that never reach one — an argument the schema rejects, a tool name the model invented —
  and those are the interesting ones.
- **It never blocks a call.** The interceptor captures references and returns; building the record
  and appending it happen afterwards, on a queue that serializes writes so two calls finishing
  together cannot interleave halfway through a line.
- **It never fails loudly.** An unwritable directory, a full disk, a value that will not serialize:
  all end as a dropped line, never as a failed tool call.

The `arguments` sample keeps up to 500 characters per string and 20 entries per
array or object. The logger redacts values whose keys look like credentials.

## What the tool surface costs, and why it is written the way it is

A tool list can be sent repeatedly during a turn. Descriptions and nested field schemas therefore
add recurring context cost. Two rules guide the surface:

- **Keep shared knowledge in the skill.** Workflow design, field semantics, execution behavior
  and recipes belong in the hybridflow skill's targeted references. Tool descriptions explain
  the operation, arguments and immediate write hazards, with reference paths where needed.
  Reusing a Zod schema avoids source drift but still repeats its descriptions in each exposed
  tool schema, so those descriptions stay short. Shared writable card fields keep creation and
  partial patches consistent; strict validation and revision forwarding remain in place.
- **Tool results are serialized compact.** `ok()` in `tools-common.ts` never indents: the only
  reader is a model, and indentation is a quarter of a chain listing and nearly half of a
  `cv_overview`. Files *written to the store* keep their pretty form — those a human reads, in a
  git diff.

## Deploying to a server

`bin/stage-kiao-mcp.sh <dest>` builds and tests the package, then stages the self-contained bundle
a server deployment installs (under `/opt/kiao-worker/kiao-mcp`) and the kiao image ships
(`/opt/kiao/kiao-mcp`). worker is pointed at it with
`KIAO_WORKER_MCP_PATH`, and `KIAO_WORKER_MCP_SERVERS` chooses which servers a turn
gets — `files,hybridflow` by default. A deployment with servers of its own
overlays their entrypoints into the bundle's `dist/` and names them here beside these.

The dependency tree is installed on the *build* host, so a target needs `node` and not `npm` —
which is what the kiao image ships. The staged servers' only runtime dependencies are registry
packages — the `file:` dependencies are dev-only, used by the tests — so there is nothing to
vendor beside the bundle. The staging script starts every entrypoint before it declares
success, so a runtime import of one added later fails the build instead of the deployment.

It **compiles from source** rather than reusing whatever `dist/` is on the build host. Nothing
rebuilds these servers in passing any more, so trusting a stale `dist/` was the one way a release
could silently ship last month's tools. `bin/build-all.sh` runs the staging once into
`dist/kiao-mcp`; the image build copies the bundle from there. The unit tests run in the same step: a broken
server fails the deploy rather than the first turn that reaches for it.
