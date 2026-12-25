---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# hybridflow-store

`operation/hybridflow-store` keeps the boards and the flow nodes on them, in PostgreSQL. It is a
Go service in hexagonal layout, authenticating against the same Keycloak realm as
[worker](/operation/worker/docs/README.md) and with the same realm role, so a caller that
reaches one reaches the other with no second login.

[Build and run](#build-and-run) · [Tests](#tests) · [API](#the-api) · [Code map](#code-map) · [Global designs](/docs/solution-design/README.md)

## The documents

- [The schema](/operation/hybridflow-store/docs/schema.md) — why the boards left
  the store for PostgreSQL, the tables, and the migration history.
- [The board UI](/exchange/dashboard/docs/plugins/hybridflow/board-ui.md) — the board's URL,
  the gestures, and what the browser mints, merges and keeps.
- [Interactions](/docs/solution-design/partitions/hybridflow/interactions.md) — how Dashboard,
  worker and this service meet around one flow node, and on what credential.
- [Configuration and deployment](/operation/hybridflow-store/docs/deployment.md) —
  the environment variables, and where the service runs in each environment.

## The layout

```
operation/hybridflow-store/
├── core/
│   ├── entities/   boards, flow nodes and their tasks, agents, runners — pure Go, no driver
│   ├── ports/      what the core asks of the outside world
│   └── services/   the rules, written against the ports
├── adapters/
│   ├── postgres/   the ports over PostgreSQL, and the schema migrations
│   ├── httpapi/    the services as a JSON API
│   ├── auth/       Keycloak JWTs — the ones worker accepts
│   └── memory/     the ports in maps: what the tests are written against
├── lib/            logging, httpx, config — what two or more of them share
└── main.go         the composition root, and the only file that knows both halves exist
```

`core/` imports no adapter — not a line — and the tests of it are `package services_test`, holding
the in-memory store. So every rule is checked with no database anywhere near it; the suite that does
need one (`adapters/postgres`) checks the three things only a database can promise.

The store gives each AI and Human flow node a `task` row keyed by that node's ID. The row
holds the description, settings and conversation handoff. Each linked conversation has a
`task_conversation` row. The optional primary supplies the conversation for playback. See the
[Hybridflow concept catalog](/docs/architecture/data/hybridflow-concept-catalog.md).

## Build and run

```bash
./build.sh                      # linux/amd64, static, no CGO
go build ./... && go test ./...  # what CI would do

KIAO_HYBRIDFLOW_STORE_DATABASE_URL=postgres://…/hybridflow \
KIAO_HYBRIDFLOW_STORE_AUTH_MODE=debug \
KIAO_HYBRIDFLOW_STORE_CORS_ORIGINS=http://localhost:3000 \
  go run .
```

The schema is brought up to date at startup, before the listener opens. There is no separate
migration step to remember, and no way to serve against a schema this binary was not built for.

Configuration is the table in [the deployment document](deployment.md). Two of the variables are deliberately
worker's own names (`KIAO_KEYCLOAK_ISSUER_URI`, `KIAO_KEYCLOAK_JWK_SET_URI`): the realm is one
realm, and the pair reads the same two lines of the same environment file.

## Tests

For [coverage](../../../bin/architecture/README.md#test-coverage), run
`npm run coverage -- --component hybridflow-store` from the base checkout. It manages a
temporary PostgreSQL instance with local Docker. The report names any skipped cases.
For a direct Go run, choose the offline suite or supply your own disposable database.

```bash
go test ./...                                    # everything that needs no database

docker run -d --name kiao-wf-test -e POSTGRES_PASSWORD=test -p 45432:5432 postgres:16.16-alpine
KIAO_HYBRIDFLOW_STORE_TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:45432/postgres \
  go test ./...                                  # and the ones that do
```

The split is on purpose. **The rules are tested without a database** — `core/services`' tests hold
the in-memory store (`adapters/memory`), so a rule that quietly needed SQL would not compile. The
suite that does need PostgreSQL tests the three things only a database can promise: the conditional
claim (twenty goroutines, one row, one winner), the deferred chain a pasted batch relies on,
and the change log the triggers write. Each of its tests gets a schema of its
own in the given database, created and dropped around it, so it is parallel-safe and leaves nothing.

Requires PostgreSQL 15 or later with current security updates; the image ships PostgreSQL
16.16 or later in the 16.x line.

## The API

Every route needs a Keycloak token carrying `files_user`, except `GET /healthz`.

| | |
| --- | --- |
| `GET /search` | Compact board, workflow and card hits. The query `q` also matches board and workflow descriptions, which appear in the results. Filter by `kind`, `board`, `type`, `status`, `tag` and `archived=1`. Follow `nextOffset` with `offset`. Default limit 25, maximum 100. |
| `POST /board-instances` | Create a filled board, its workflow groups and cards atomically. Internal graph and schema references use source-local IDs. |
| `GET /boards/{handle}/clipboard` | Read a consistent version 2 board archive, including saved values and all members. |
| `POST /boards/clipboard` | Paste `{"clipboard": …}` atomically with fresh IDs. Accepts a JSON object or its verbatim text in a request up to 100 MiB. Optional `name` and `folderId` select the destination. |
| `POST /boards/{handle}/flow-nodes/clipboard` | Paste selected cards, optionally into a workflow at a preferred spot. Task copies start in draft. |
| `POST /boards/{handle}/flow-nodes?validate=1` | Validate the same creation batch without persisting it. |
| `POST /boards/{handle}/geometry` | Measure live cards, workflow frames, intersections and free space. Choose `cards`, `workflow` or the whole board. Optional `proposed` positions and `proposedSizes` (each keyed by card ID) return an additional report from the same snapshot. Cards expose effective dimensions and explicit resize minima. Supply current rendered `measuredHeights` for natural heights. Changing the effective width invalidates that measurement. |
| `POST /boards/{handle}/layout/plan` | Plan a serpentine path and report its geometry. Optional `origin`, `columns`, `columnGap` and `rowGap` override the grid defaults. Apply the returned `moves` with their `ifMatch` revisions. |
| `PATCH /boards/{handle}/layout` | Move or resize cards atomically. Each move needs `id`, `ifMatch` and `spot`. Supply `size` to resize. An empty `moves` array returns `{"placed":0}`. |
| `GET /healthz` | liveness, unauthenticated and untraced |
| `GET /schema-values` | JSON Schema cards from all boards. Each entry carries its `value` and optional `uiSchema` for forms. |
| `GET /schema-values/{id}` | resolve a task output schema |
| `GET /schema` | the migration ledger: which version this instance is on |
| `GET /boards` | board summaries including names, handles, statuses and link styles |
| `GET /task-conversations` | Distinct task links in `conversationIds` and direct board links in `boardConversationIds`, including archived tasks and boards. Supply `?since=<cursor>` to wait for changes. An unchanged cursor returns HTTP 204. |
| `GET /task-conversations/{id}` | Current task references with board slug, flow node ID, title and any required container profile. |
| `DELETE /task-conversations/{id}` | Remove all board and task links to a deleted conversation and publish changes for the affected boards and nodes. |
| `POST /boards` | create a board with a `name` and optional `folderId`, `status` and `linkStyle` |
| `GET /boards/{handle}` | **the board, whole**: its flow nodes, and the change cursor it was read at |
| `PATCH /boards/{handle}` | edit the board name, slug, status, link style, group values, files or destination, archive it or move it to a classification folder |
| `DELETE /boards/{handle}` | the board and everything on it |
| `GET,POST /folders/boards` | list board folders or create one with `{ "name": "…" }` |
| `PATCH,DELETE /folders/boards/{id}` | rename a folder or remove it and return its boards to the top level |
| `GET /flow-nodes/{id}/board` | resolve a flow node ID to its board summary |
| `POST /boards/{handle}/flow-nodes` | create flow nodes; several at once, because a paste is one gesture |
| `GET /boards/{handle}/workflows/{id}/clipboard` | export a workflow and its members as versioned clipboard JSON |
| `POST /boards/{handle}/workflows/clipboard` | paste `{ "clipboard": …, "spot": { "x": …, "y": … } }`; omit `spot` to place below existing flow nodes |
| `POST /boards/{handle}/workflows/{id}/move` | move the workflow and its members to `{ "destinationBoardId": "…" }` and return `204` |
| `PATCH /boards/{handle}/workflows/{id}` | edit the name, `workflowFolder` or `files`, or change shared values using `setValues` and `removeValues` |
| `PATCH /boards/{handle}/flow-nodes/{id}` | change the fields the patch names, and no others |
| `DELETE /boards/{handle}/flow-nodes` | remove flow nodes |
| `POST /boards/{handle}/flow-nodes/{id}/chain` | link to the flow node played next, or unlink |
| `POST /boards/{handle}/flow-nodes/{id}/play` | claim a Ready or Done flow node for a run and detach a Done AI flow node's previous chat |
| `POST /boards/{handle}/flow-nodes/{id}/played` | finish the claimed flow node and commit its output and any workflow value updates |
| `POST /boards/{handle}/flow-nodes/{id}/pass` | complete a limiter pass at the supplied flow node revision and return the selected `successor` ID or `""` when the branch ends |
| `POST /runs/{run}/settle` | free every flow node a run still holds — what a restart calls |
| `GET /changes` | what happened after a cursor; `?wait=1` holds the request until something does |
| `GET,POST /agents` | the managed agents; create |
| `GET,PATCH,DELETE /agents/{id}` | one agent |
| `POST /agents/{id}/publish` | publish the draft as the next immutable version; supports `If-Match` |
| `GET /agents/{id}/versions` | all published configurations, oldest first |
| `GET,POST /runners` | the runners; create |
| `GET,PATCH,DELETE /runners/{id}` | one runner |
| `POST /runners/{id}/heartbeat` | the runner is alive: stamps its last seen |

Agent routes forward to [agentic-resource-manager](../../agentic-resource-manager/docs/README.md).
The [HTTP middleware](../adapters/httpapi/router.go) lets the proxy flush each event and
forward response trailers. An interrupted upstream stream ends with a transport error
so the client can detect a partial response. [Streaming tests](../adapters/httpapi/agent_proxy_test.go)
cover HTTP/1.1 and HTTP/2.

The resource manager owns source editing, publication, deletion confirmation and package delivery.
A task conversation pins its selected publication. Replaying a completed task creates a conversation
with the current publication.

`{handle}` is a board's id **or** its slug: the client that has a URL holds a slug and the client
that has a flow node holds an id, and neither should have to know which the other uses.

Supply `folderId` to create a board directly in a folder or to move an existing board. An empty
string places it at the top level. Moving a board preserves its slug and flow nodes.

Moving a workflow keeps its ID and its members' IDs, statuses, conversations and execution
records. The store places the group below the destination's cards in the same transaction.
It removes successor links and board-local value type references that would cross boards.
The request conflicts if a member is running or a role ID is already used on the destination.
A retry with the same destination succeeds once the workflow is there.

Boards share the flow node status values and default to `ready`. A board status changes through
an explicit board patch. The board's `linkStyle` accepts `curves` (default), `lanes` or
`straight`. Board clipboard data preserves the status and link style.

Boards and workflows both accept a `values` object, `files` and a destination on creation
(`boardFolder` or `workflowFolder`). Folder expressions can use group values. Files are DCMS
links. PATCH accepts `setValues` and `removeValues` for top-level keys. A supplied file list
replaces the list. Use `""` to clear the destination and `[]` to clear the list.
[Context resolution and Start](../../../docs/user-manual/hybridflow/workflows.md)

### Four conventions worth reading once

**A board's slug is its public ID.** Send `slug` in a patch to change its URL. It accepts up to 63
lowercase letters and digits separated by hyphens. A patch can set `name` and `slug` together.
The internal ID continues to identify the board and its flow nodes.

**`If-Match: <revision>` is what makes a write conditional.** With it, the write either lands on
that revision or comes back `409` — read the thing again and decide against what it now says.
Without it, the write does not care, which is what a run's status write means and what a person's
rename does not. A malformed `If-Match` is `400` rather than ignored: a client that meant to be
conditional and silently was not would overwrite somebody.

**One flow node has one revision.** The API includes task fields such as `body` and
`settings` in the same `flowNode` object. `If-Match` checks the flow node's revision for
every write, including a patch that touches only task fields.

Human task requests accept `assignee` as optional text containing a name or role. Reads include
it when set. A patch with `"assignee": ""` clears the value. Converting a Human task to another
type also clears it. Board and card copies retain the value on Human tasks.

Board creation and patches accept `aiDefaults` with `agent`, `harness`, `profileId`, `model`,
`effort` and `permission`. A patch replaces the whole selection. Send `{}` to clear it.
New AI tasks inherit missing choices at creation. Explicit settings take precedence and
existing tasks keep their settings. Board archives carry the defaults and omit conversation links.

Boards and tasks expose the primary conversation in `chat` and the secondary IDs in
`secondaryChats`. On a task, writing `chat` replaces the primary link and preserves the other
conversations. Within-store moves can supply both fields on task creation.
To edit one membership, patch the board or node with
`{"conversation":{"id":"…","action":"promote"}}`. The actions are `add` (secondary on first
attachment), `promote`, `demote` and `unlink`. Promoting a linked conversation makes the previous
primary secondary. Demotion keeps the link.

The worker uses the `fork` action to attach a new conversation to a task. The edit supplies
the fork's `id`, its `sourceId`, its `containerProfile` and the `primary` flag. The store checks
the source's membership and applies the new link and playback selection in one task revision.

**Read the board, then watch from the cursor it gave you.** `GET /boards/{handle}` answers with a
`cursor`; `GET /changes?since=<cursor>&board=<id>&wait=1` is answered the moment anything on that
board moves, and names the flow node that moved. There is no window between the read and the watch, and
a client watching one board is never woken by another board's turns.

`KIAO_AGENTIC_RESOURCE_MANAGER_URL` selects the agent service; its technical bearer uses
`KIAO_AGENTIC_RESOURCE_MANAGER_SERVICE_TOKEN`. Agent identities are resolved through HTTP.
`POST` and `GET /boards/{handle}/flow-nodes/{id}/executions` record and read immutable
execution provenance. New run claims include `agentPackage: true`.

## Code map

| | |
| --- | --- |
| `core/entities/` | boards, flow nodes (`flow_node.go`) and their tasks (`task.go`), agents, runners — pure Go, no driver |
| `core/ports/` | what the core asks of the outside world, as interfaces and nothing else |
| `core/services/` | the rules: `boards.go`, `flow_nodes.go` (including the two calls a play is made of), `agents.go`, `runners.go` |
| `adapters/agentclient/` | Agent identity lookup and API forwarding to the resource manager |
| `adapters/postgres/` | the ports over PostgreSQL; `migrate.go` and `schema/` are the schema's history |
| `adapters/httpapi/` | the routes, the DTOs, the middleware chain |
| `adapters/auth/` | Keycloak JWTs — the ones worker accepts, and why it is a copy |
| `adapters/memory/` | the ports in maps: a test adapter, not a deployment option |
| `lib/` | `logging`, `httpx`, `config` — what two or more of them share |

`core/` imports no adapter. Nothing under it knows PostgreSQL, HTTP or Keycloak exist; `main.go` is
the only file that knows both halves do.
