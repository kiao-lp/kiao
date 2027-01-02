---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# HTTP fallback

Read when `kiao-hybridflow` MCP is absent or its transport is unavailable. This reference defines
connection, authentication, HTTP request envelopes and the endpoint map. Shared behavior lives
in [operations](operations.md), [cards](cards.md), [chains](chains.md),
[structured data](structured-data.md) and the targeted references linked
from the skill. Use the same semantics regardless of transport.

## Reaching the boards

Prefer the worker that hosts the current turn. It accepts the turn token, attributes writes to the turn owner and provides playback and validation. Set the base once in Bash.

```bash
HYBRIDFLOW="${WORKER_URL:?worker address required}/hybridflow-runner"
HEADERS=()
if [[ -n "${KIAO_MCP_ACCESS_TOKEN:-}" ]]; then
    HEADERS=(-H "Authorization: Bearer $KIAO_MCP_ACCESS_TOKEN")
elif [[ "${KIAO_MCP_NO_AUTH:-}" != 1 && "${KIAO_MCP_NO_AUTH:-}" != true ]]; then
    echo "This worker needs its turn credential" >&2
    exit 1
fi
curl --fail-with-body -sS "${HEADERS[@]}" "$HYBRIDFLOW/search?kind=workflow&limit=10"
```

Direct store access supports persisted board operations. If the environment supplies `KIAO_WORKER_HYBRIDFLOW_URL` and `KIAO_WORKER_HYBRIDFLOW_TOKEN`, use that URL as the base and the service token as Bearer. Send `X-Kiao-Actor` with the agent's own identity on service-token writes. Keep credentials out of logs and messages. Use the worker that received Play for all [run controls](execution/runs.md), including delegated runs. Set [runner assignments](execution/runners.md) on cards before Play.

## Board clipboard

`GET /boards/{handle}/clipboard` returns the portable board object. Send it to `POST /boards/clipboard` inside `{"clipboard": …}`. Optional `name` and `folderId` select the destination. [Copying](reuse/copying.md)

## Requests and errors

Paths below are relative to `$HYBRIDFLOW`. `{handle}` accepts a board slug or id; ids come from
reads. Requests with a JSON body use `Content-Type: application/json`. Conditional writes use
`If-Match: <revision>` from the edited object. For example, after reading the actual id and revision:

```bash
curl --fail-with-body -sS -X PATCH "$HYBRIDFLOW/boards/major/flow-nodes/<card-id>" \
  "${HEADERS[@]}" -H 'Content-Type: application/json' \
  -H 'If-Match: <revision>' -d '{"status":"ready"}'
```

Replace angle-bracket placeholders before calling. Use `--data-binary @request.json` for a body
prepared in a file, especially when it includes Markdown or literal interpolation placeholders.
A board read returns `board`, `flowNodes`, `workflows` and
`cursor`. Collection listings use the corresponding collection name, such as `boards` or `agents`.

| Status | Meaning and response |
|---|---|
| `201` | Created; read returned objects and minted ids. |
| `204` | Deleted successfully; no JSON body. |
| `400` | Malformed request or invalid domain configuration; inspect the error and repair it. |
| `401` | Missing or invalid credentials. |
| `404` | Object or board not found. Refresh discovery. |
| `409` | Revision conflict or object held by a run; read current state before deciding how to proceed. |
| `503` | Backend unavailable or unconfigured; inspect the reported reason. |

Errors return `{"error":"…"}`. A transport failure during a write can leave its result uncertain;
inspect the state before retrying. Start work through the worker’s `/chain-runs/play` endpoint. The worker owns the store's low-level claim and settlement routes. [Run lifecycle](execution/runs.md)

## Request envelopes

MCP tool schemas remain the contract for MCP arguments. Over HTTP, put handles and object ids
in the URL and revisions in `If-Match`; the body contains the resource change itself.
Optional fields below are supplied only when needed.

| Operation | HTTP body |
|---|---|
| Create board | `{"name":"Major"}` |
| Patch board | Changed `name`, `archive`, `folderId`, `boardFolder`, `files`, `setValues` or `removeValues`. |
| Create cards | `{"flowNodes":[<card>, ...]}` with fields from [cards](cards.md). |
| Patch card | Changed card fields directly, with no `patch` wrapper. |
| Delete cards | `{"flowNodes":["<id>", ...]}` |
| Chain card | `{"flowNode":"<target-id>"}`; empty target unlinks. |
| Create workflow ([group rules](reuse/workflows.md)) | `{"name":"Release","flowNodes":["<id>", ...]}`; both fields optional. |
| Paste workflow ([clipboard format](reuse/copying.md)) | `{"clipboard": <copy response>, "spot": {"x": 100, "y": 200}}`; `spot` is optional. |
| Patch workflow | Changed `name`, `workflowFolder`, `files`, `setValues` or `removeValues`. |
| Rename runner | `{"name":"New name"}` |
| Delete workflows | `{"workflows":["<id>", ...]}` |
| Create or patch agent | Supplied [agent fields](execution/agents.md), without a wrapper. |
| Publish agent | `{"bump":"minor"}` for a minor version. Default is patch. Send `If-Match` when based on a read. |
| Create runner | `{"name":"local"}` |

## Endpoint map

Paths are relative to the base above. Rows marked **worker** use local runner state or the local harness.

| MCP tool | HTTP call |
|---|---|
| `hybridflow_search` | `GET /search?q=…&kind=…&board=…&type=…&status=…&tag=…&limit=…&offset=…`. Default limit 25, maximum 100. Pass `archived=1` to include archives. |
| `board_folders` | `GET, POST /folders/boards` and `PATCH, DELETE /folders/boards/{id}`. Create and rename take `{"name":"…"}`. |
| `board_list` | `GET /boards`; `?archived=1` includes archives |
| `board_create` | `POST /boards` |
| `board_get` | `GET /boards/{handle}` returns active nodes and links. For statistics or a full backup, HTTP also accepts `?archived=1`. |
| `board_patch` | `PATCH /boards/{handle}` |
| `board_delete` | `DELETE /boards/{handle}` |
| `board_add_cards` | `POST /boards/{handle}/flow-nodes`. Append `?validate=1` to check without writing. Raw HTTP uses UUIDs for graph references. |
| `board_instantiate` | MCP selects and renders templates before writing. For filled definitions use `POST /board-instances` with `{board,workflows,flowNodes}`, workflow paste below or `POST /boards/{handle}/flow-nodes/clipboard` with `{flowNodes,workflow?,spot?}`. Source-local IDs are remapped on paste. |
| `board_geometry` | `POST /boards/{handle}/geometry` measures effective rectangles. Optional `proposed` positions and `proposedSizes` keyed by card ID preview the changes together. |
| `board_layout` | Plan a serpentine with `POST /boards/{handle}/layout/plan`. [Executable curl example](geometry.md). Apply with `PATCH /boards/{handle}/layout` and `{"moves":[{"id":"…","ifMatch":2,"spot":{"x":80,"y":64},"size":{"w":280}}]}`. Size is optional. All revisions must match. |
| `board_check_card` | **Worker** `POST /boards/{handle}/flow-nodes/{id}/check`. Optional `text` string array, sample `input`, `evaluateRoutes` and sample `output`. |
| `board_submit_human` | Check a typed response using the worker's `check` route, then `PATCH /boards/{handle}/flow-nodes/{id}` with `{"status":"done","output":…}` and the observed revision. |
| `board_card_executions` | `GET /boards/{handle}/flow-nodes/{id}/executions`. MCP pages summaries newest first. HTTP returns full recorded configurations oldest first. |
| `board_get_card` | `GET /boards/{handle}/flow-nodes/{id}` |
| `board_patch_card` | `PATCH /boards/{handle}/flow-nodes/{id}` |
| `board_delete_cards` | `DELETE /boards/{handle}/flow-nodes` |
| `board_chain_card` | `POST /boards/{handle}/flow-nodes/{id}/chain` |
| `board_card_usage` | `GET /boards/{handle}/flow-nodes/{id}/usage` |
| `board_schema_values` | `GET /schema-values` or `GET /schema-values/{id}` |
| `workflow_create` | `POST /boards/{handle}/workflows` |
| `workflow_get` | `GET /boards/{handle}/workflows/{id}` |
| `workflow_copy` | `GET /boards/{handle}/workflows/{id}/clipboard` |
| `workflow_paste` | `POST /boards/{handle}/workflows/clipboard` |
| `workflow_patch` | `PATCH /boards/{handle}/workflows/{id}` |
| `workflow_delete` | `DELETE /boards/{handle}/workflows` |
| `agent_list` | `GET /agents` |
| `agent_create` | `POST /agents` |
| `agent_get` | `GET /agents/{id}` |
| `agent_patch` | `PATCH /agents/{id}` |
| `agent_publish` | `POST /agents/{id}/publish`. After the owner accepts a `pushConfirmation` warning, pass its token as `confirmation`. |
| `agent_versions` | `GET /agents/{id}/versions` |
| `agent_delete` | `GET /agents/{id}/deletion` to inspect; `DELETE /agents/{id}?confirmation=…` after confirmation |
| `runner_list` | `GET /runners` |
| `runner_create` | `POST /runners` |
| `runner_get` | `GET /runners/{id}` |
| `runner_patch` | `PATCH /runners/{id}` |
| `runner_delete` | `DELETE /runners/{id}` |
| `runner_options` | **Worker** `GET /options`. |
| `run_start` | **Worker** `POST /chain-runs/play` with `{path,flowNodeId,name?,predecessorId?}`. |
| `run_inspect` | **Worker** `GET /chain-runs` returns `{runs}`, oldest first. MCP filters and pages summaries or returns one run by ID. |
| `run_script_logs` | **Worker** `GET /chain-runs/{id}/script-logs` returns `{scripts}` for the run ID. [Scripts](execution/system-scripts.md) |
| `run_control` | **Worker** `POST /chain-runs/{stop,resume,restart,forget}` with `{runId}`. For resume set `startTurn:true` to start immediately. |
| `board_changes` | `GET /changes?since=&board=&limit=` |
| `hybridflow_schema` | `GET /schema` |

Single-object deletes carry the id in the URL and no body. Collection deletes carry the
id list in the body. MCP also provides compact projections, batch-key resolution and template previews.

## Watching over HTTP

Read the board, keep its cursor, and request changes from that point:

```bash
curl --fail-with-body -sS "${HEADERS[@]}" \
  "$HYBRIDFLOW/changes?since=$cursor&board=$board_id&wait=1"
```

`board` is the board **id**, not its slug. `wait=1` holds for a change or approximately 25 seconds;
without it the request returns immediately. `limit` caps the page, and `more` asks the caller to
fetch another page from the returned cursor. MCP's `board_changes` always returns immediately.
Event fields and when observation is useful are described in [observation](operations/observation.md).

## Conversations and deployment operations

A run's `chat` identifies its conversation on the same worker. Read `GET /conversations/{id}` when the transcript is needed. The worker protocol also covers conversation management, interruptions, harness capabilities, profiles and attachments. For source edits, dependency diagnostics and releases of skills, agents and MCP packages, use the `kiao-agentic-resources` skill and the manager API. [Worker wire protocol](/docs/solution-design/protocol.md) · [Agentic resource manager](/operation/agentic-resource-manager/docs/README.md)
