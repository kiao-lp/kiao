---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# hybridflow-store — the schema

Boards store flow nodes, workflow groups, tags and successor links. The `runner` table identifies
the machines that can run them. Agent configurations live in Git/APM projects.
`task_usage` holds one row per report the harness sends. `task_execution` records the immutable
agent publication and resolved settings of each execution. Read the
[agentic resource design](../../../docs/solution-design/agentic-resources.md) for package delivery.

AI, Human, Hybrid and Call flow nodes each have a `task` row keyed by the flow node. Start, Kiao Ready, End, Shutdown, Scheduler,
Harness usage and both gateways execute in the runner.
V070 adds `task.assignee` for the name or role shown on a Human task card. Existing tasks
receive the empty value at startup.

V071 adds `flow_node.script_type`. All scripts retain the `system-script` node type.
The migration assigns `system` to existing scripts without changing revisions or edit history.
A check constraint permits `system`,
`python` or `nodejs` on scripts and requires an empty value elsewhere. When a runner claims
a Python or Node.js script, the store requires `X-Kiao-Script-Types: 1` under the row lock
so a shell-only runner cannot take it. [Script playback](../../worker/docs/playing-board.md)

## Why a database

**Several models play flow nodes of one board at the same time while a person rearranges it.** Each of the rules that takes is a line of SQL:

| the rule | how it holds |
| --- | --- |
| two writers, two fields of one flow node, both kept | `UPDATE flow_node SET status = …` and `UPDATE flow_node SET title = …` touch different columns |
| a stale write is refused, not silently applied | `WHERE revision = $n`, and the row count is the answer |
| a flow node is played by one run | `SELECT … FOR UPDATE` locks the row while checking `run_id` and status, claiming the flow node and detaching a completed AI chat |
| a client learns what changed without polling the board | `change_event` + `LISTEN/NOTIFY` |

`flow_node.completion` records the database order of completed results. When a chain reaches a
parallel gateway that already completed, its claim checks that each incoming flow node completed
after the gateway's last firing. A repeatable node in Ready contributes a result when its
completion is positive. Flow nodes predating completion tracking start at zero.

[V072](../adapters/postgres/schema/V072__harness-usage.sql) adds the `harness-usage` event
and its nullable `flow_node.harness_usage` JSON object. Only this type can store a condition.
A write replaces the whole `harnessUsage` object. Changing the type clears it. Drafts can omit
fields. A claim requires `harness`, a positive `windowMinutes`, `operator` (`>=` or `<=`) and
an integer `percent` from 0 to 100. Zero is a valid threshold. The runner checks the selected
account and limit at execution time.

The board and workflow rows each own a JSON object (`runtime_values`), a destination
(`context_folder`) and an ordered list of source links (`files`). V057 gives existing boards
empty defaults and renames the workflow destination column in place. Successful task
completion merges workflow fields in the same transaction as the guarded flow node release.

## Classification folders

`folder` stores names and IDs by collection scope. Names are unique within their scope,
ignoring case. The `Folders` service, repository and HTTP routes can serve another collection
by binding it to its own scope.

Membership lives on the classified record. Boards carry a nullable `folder_id` and a
`folder_scope` constrained to `boards`. The composite foreign key restricts each board to
folders in that scope and clears membership when a folder is deleted. The board keeps its
ID, slug and flow nodes. Another collection can use the same foreign-key pattern with its own
scope and member table. Migration V045 starts existing boards at the top level.

## The schema

[V090](../adapters/postgres/schema/V090__card-tests.sql) stores portable definitions in
`flow_node.card_tests`. [V091](../adapters/postgres/schema/V091__card-test-campaigns.sql)
keeps each run in `card_test_campaign` and each attempt in `card_test_attempt`.
It carries the existing single attempt into history. Starting a campaign checks
the card revision and reserves execution in one transaction. Attempt and evaluation
writes leave the revision and change feed intact. Removing a test prunes its
single-run history. Campaign evidence stays with the card and cascades on deletion.
[Card test contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/card-tests.md)

<!-- kiao:diagram
```plantuml
@startuml
skin rose
hide empty methods

class board <<table>> {
  **id** : uuid <<PK>>
  name : text <<unique, lower(name)>>
  description : text
  slug : text <<unique — the URL handle>>
  link_style : text <<curves|lanes|straight>>
  runtime_values : jsonb
  context_folder : text
  files : text[]
  created_at : timestamptz
  updated_at : timestamptz
  revision : bigint
  archived_at : timestamptz
}

class flow_node <<table>> {
  **id** : uuid <<PK>>
  board_id : uuid <<FK cascade>>
  title : text
  type : text <<ai|human|hybrid|call|system-script|start|kiao-ready|end|shutdown|scheduler|harness-usage|gateway|exclusive-gateway|limiter|note|value|role>>
  status : text <<draft|ready|todo|blocked|running|waiting-refresh|interrupted|done|error>>
  repeatable : boolean
  execution_chat : text <<repeatable AI execution>>
  --
  input_type : text <<expected schema ID — V081>>
  output_type : text <<declared schema ID — V033>>
  output : jsonb <<last result>>
  scheduled_at : text <<local datetime, reference or recurrence — V082>>
  duration : text <<alternative fixed wait from play — V024>>
  call_options : jsonb <<Call task options — V086>>
  harness_usage : jsonb <<usage condition — V072>>
  kiao_ready_enabled : boolean <<Kiao Ready option — V083>>
  kiao_ready_runner : text <<optional automatic card runner ID — V088>>
  delete_workflow_folder : boolean <<End option — V078>>
  limiter_max_passes : integer <<configured number of first-branch passes — V043>>
  limiter_remaining_passes : integer <<first-branch passes left — V043>>
  spot_x : integer
  spot_y : integer
  size_w : integer <<resized width — V039>>
  size_h : integer <<resized height, or NULL for the natural one — V039>>
  --
  run_id : text <<the one run holding it>>
  claimed_at : timestamptz
  workflow_id : uuid <<the workflow grouping it, or NULL — V020>>
  created_at : timestamptz
  updated_at : timestamptz
  revision : bigint
}

class task <<table>> {
  **flow_node_id** : uuid <<PK **and** FK cascade>>
  body : text <<task description>>
  assignee : text <<optional name or role on a Human or Hybrid task>>
  multi_part_template : boolean <<fill the description when instantiating a copy>>
  criteria : jsonb
  complexity : integer
  --
  agent : text <<agent ID or legacy harness ID>>
  harness : text
  profile_id : text
  model : text <<selected model>>
  effort : text
  permission : text
  folder : text <<task folder link or expression>>
  runner : text <<a runner's id, or NULL for wherever>>
  settings_extra : jsonb
  --
  on_success_mode : text <<continue|end>>
  on_success_compact : boolean <<the chat shortened when the task ends>>
}

class task_conversation <<table>> {
  **flow_node_id** : uuid <<PK, FK task cascade>>
  **conversation_id** : text <<PK, worker registry ID>>
  is_primary : boolean
}

class task_usage <<table>> {
  **id** : uuid <<PK — minted by the reporter>>
  flow_node_id : uuid <<FK task cascade>>
  reported_at : timestamptz <<when the harness said it>>
  run_id : text <<the run reporting, or ''>>
  model : text <<the slug as said, or ''>>
  input_tokens : bigint
  output_tokens : bigint
  cache_read_tokens : bigint
  cache_write_tokens : bigint
  reasoning_tokens : bigint <<split out, never added on top>>
  cost_usd_micros : bigint <<NULL for unknown>>
  extra : jsonb <<carried, nothing reads it>>
}

class flow_node_tag <<table>> {
  **flow_node_id** : uuid <<PK, FK cascade>>
  **ordinal** : integer <<PK>>
  tag : text <<unique per flow node, case-insensitive>>
}

class flow_node_successor <<table>> {
  **flow_node_id** : uuid <<PK, FK cascade — the source>>
  **successor_id** : uuid <<PK, FK cascade — the target>>
  ordinal : integer <<successor order>>
  label : text <<optional branch label — V073>>
}

class flow_node_route <<table>> {
  **flow_node_id** : uuid <<PK, composite FK to the link>>
  **ordinal** : integer <<PK, evaluation order>>
  condition : text <<CEL>>
  successor_id : uuid <<composite FK to the link>>
}

class workflow <<table>> {
  **id** : uuid <<PK>>
  board_id : uuid <<FK cascade>>
  name : text
  description : text
  runtime_values : jsonb
  context_folder : text
  files : text[]
  created_at : timestamptz
  updated_at : timestamptz
  revision : bigint
}

class task_execution <<table>> {
  **id** : text <<PK — turn ID>>
  flow_node_id : uuid <<FK cascade>>
  conversation_id : text
  turn_id : text
  runner_id : text
  run_id : text
  harness : text
  model : text
  effort : text
  agent_id : text
  agent_repository : text
  agent_commit : text <<full Git SHA>>
  configuration : jsonb <<immutable resolved configuration>>
  at : timestamptz
}

class runner <<table>> {
  **id** : uuid <<PK>>
  name : text <<unique, lower(name)>>
  last_seen : timestamptz <<the heartbeat; moves no revision>>
  created_at : timestamptz
  updated_at : timestamptz
  revision : bigint
}

class schema_migration <<table>> {
  **version** : integer <<PK>>
  name : text
  checksum : text <<frozen once applied>>
  applied_at : timestamptz
  duration_ms : integer
}

board "1" *-- "0..*" flow_node : holds >
flow_node "1" *-- "0..1" task : carries work >\n(ai, human or hybrid)
task "1" *-- "0..*" task_conversation : links >
task "1" *-- "0..*" task_usage : spent >
flow_node "1" *-- "0..*" task_execution : executed >
flow_node "1" *-- "0..*" flow_node_tag : wears >
flow_node "1" <-- "0..*" flow_node_successor : source >
flow_node "1" <-- "0..*" flow_node_successor : target >
flow_node_successor "1" <-- "0..*" flow_node_route : chooses >
runner "0..1" <-- "0..*" task : pinned to >\n(a reference, not a FK)
board "1" *-- "0..*" workflow : holds >
workflow "0..1" <-- "0..*" flow_node : grouped in >\n(set null)

note bottom of flow_node
  A write names the fields it
  changes. `revision` is bumped
  by a trigger, so a row edited
  by hand still tells every
  client it moved.
end note

note bottom of task
  `If-Match` checks the flow node
  revision. A task write advances
  that revision in the same
  transaction.
end note

note bottom of task_usage
  Append-only: rows are never
  updated, carry no revision,
  and write no change event —
  totals are SUMs at the read.
end note

@enduml
```
-->
![Boards, flow nodes and workflow groups](schema.assets/01-plantuml.svg)

### Events

`change_event` holds the common identity and metadata. Its five concrete subtypes hold the
identifiers specific to each scope. Each event has one base row and one subtype row. Deferred
constraints validate this total, disjoint specialization when the transaction commits.

The diagram below shows only events and their references. Other entities have no fields or
relationships among themselves in this view. Generalization arrows show the event hierarchy;
dashed arrows name references to subjects, which may already have been deleted.

<!-- kiao:diagram
```plantuml
@startuml
skin rose
left to right direction
hide empty members

class change_event <<table>> {
  **seq** : bigserial <<PK>>
  at : timestamptz
  scope : text
  kind : text
  actor : text
  revision : bigint
}

class board_change_event <<table>> {
  **seq** : bigint <<PK, FK cascade>>
  board_id : uuid
}

class flow_node_change_event <<table>> {
  **seq** : bigint <<PK, FK cascade>>
  board_id : uuid
  flow_node_id : uuid
}

class workflow_change_event <<table>> {
  **seq** : bigint <<PK, FK cascade>>
  board_id : uuid
  workflow_id : uuid
}

class agent_change_event <<table>> {
  **seq** : bigint <<PK, FK cascade>>
  agent_id : uuid
}

class runner_change_event <<table>> {
  **seq** : bigint <<PK, FK cascade>>
  runner_id : uuid
}

class board <<table>>
class flow_node <<table>>
class workflow <<table>>
class agent <<table>>
class runner <<table>>

change_event <|-- board_change_event
change_event <|-- flow_node_change_event
change_event <|-- workflow_change_event
change_event <|-- agent_change_event
change_event <|-- runner_change_event

board_change_event "0..*" ..> "0..1" board : board_id
flow_node_change_event "0..*" ..> "0..1" board : board_id
flow_node_change_event "0..*" ..> "0..1" flow_node : flow_node_id
workflow_change_event "0..*" ..> "0..1" board : board_id
workflow_change_event "0..*" ..> "0..1" workflow : workflow_id
agent_change_event "0..*" ..> "0..1" agent : agent_id
runner_change_event "0..*" ..> "0..1" runner : runner_id

note bottom of change_event
  Total, disjoint specialization:
  exactly one subtype per event,
  sharing its seq and matching scope.
  Both rows are written by a trigger
  in the subject's transaction.
end note

@enduml
```
-->
![Event hierarchy and subject references](schema.assets/02-plantuml.svg)

| Field | Description |
| --- | --- |
| `seq` | Store-wide sequence number and primary key, shared by the subtype. Clients use it as a replay cursor; sequence gaps are allowed. |
| `at` | Timestamp assigned from the database transaction's start time (`now()`). Retention uses it to prune old events. |
| `scope` | Subtype discriminator: `board`, `flowNode`, `workflow`, `agent` or `runner`. The event must have exactly one matching subtype. |
| `kind` | Operation on the subject row: `created` for `INSERT`, `updated` for `UPDATE`, or `deleted` for `DELETE`. |
| `actor` | Identity of the writer or run, passed from the service to SQL triggers through `kiao.actor`, a custom transaction-scoped PostgreSQL setting. |
| `revision` | Historical copy of the changed row's own `revision`, captured after creation or update. `NULL` for a deletion. |

**References survive their subjects.** The subtype's `seq` is a foreign key to `change_event`
with `ON DELETE CASCADE`; its subject identifiers are references without foreign keys. Deleting
a board or a flow node must leave its deletion event available for replay. Retention deletes the base
event and its subtype together. Board identifiers also remain on board-related subtypes so a
board-scoped replay needs no join to a subject that may have disappeared.

**The feed remains flat.** `change_event_feed` is a read-only view joining the base event to a
union of its subtypes. The adapter reads it into `Change`, the feed projection, so `/changes`
keeps the same scopes, identifiers, ordering and cursor semantics. Triggers insert both rows
before announcing the sequence on `kiao_hybridflow`; runner heartbeats still emit no event.

### Storage invariants

**Each AI, Human or Hybrid flow node has a task row.** `task.flow_node_id` is both the primary key and
the foreign key. The shared ID gives each flow node at most one task and each task exactly one
flow node. The task row holds the description, settings and handoff options.
Each row in `task_conversation` links one conversation and records whether it is the primary.

Connections live in `flow_node_successor`, one ordered row per link. Tasks, Schedulers, Harness
usage events have at most one predecessor and successor. Shutdown accepts
at most one predecessor. Parallel and exclusive gateways allow several predecessors and successors.
A limiter allows up to two ordered successors.
An index on the target supports incoming-link checks.
The primary key supports outgoing-link reads. The API uses `onSuccess.flowNode` for types with one
successor and `onSuccess.flowNodes` for the branch lists of gateways and limiters. A parallel gateway
has `type = 'gateway'` in the database and the API. `flow_node_route` stores the ordered CEL routes of
an exclusive gateway and references the corresponding links.

[V073](../adapters/postgres/schema/V073__branch-labels.sql) adds a nullable `label` to
each link. Exclusive gateways and limiters accept `branchLabels` on the flow node, a map
from successor IDs to single-line labels of up to 32 characters. A patch replaces the map
when supplied. Send `{}` to clear all labels. Reordering successors preserves labels on
retained links. Removing a link or changing the node type clears the corresponding labels.

**The flow node revision covers the task and tags.** The adapter stamps `flow_node` in the
same transaction as each write to `task`, `task_conversation` or `flow_node_tag`, bumping the revision and appending
to the change log once. The flat `flowNode` object includes `body`, `settings`, `chat`, `secondaryChats` and
`onSuccess` alongside `title` and `type`.

**Positions and dimensions describe the canvas layout.** The editor places each card at its
flow node's `spot_x` and `spot_y`. Dragging an edge saves the selected card's dimensions in
`size_w` and `size_h`. With a null height the card grows with its contents. The database
requires positive values and the client clamps them to the type's minimum size.

**A revision is per row, not per board.** An edit conflicts only with another edit of the same flow node.
`If-Match: <revision>` on the wire is what makes a write conditional; no header is a write that does
not care, which is what a run's status write means and what a person's rename does not.

**Claims are serialized in the database.** `ClaimFlowNode` locks the flow node row before
checking its status and current claim. A retry from Chat also checks the primary link in
`task_conversation` under the same lock used by link edits. Twenty goroutines against one row give one winner
(`TestOnlyOneRunTakesAFlowNodeForReal`).

**The change log is written by triggers.** A feed with a hole in it leaves a client wrong until it
reloads, so the append cannot be something a call site may forget.

### AI task consumption

**Each AI flow node's spend lands in `task_usage`, one row per report.** The runner records
the task, the run, the model slug and the token counts it received from the harness.
The foreign key references `task`.

**Five token columns, and the rule that they are splits, not extras.** Every harness reports an
input count and an output count under some name, and most split out what was served from cache,
what was written to it, and what was spent reasoning:

| the harness says | it lands in |
| --- | --- |
| `input_tokens`, `prompt_tokens` | `input_tokens` |
| `output_tokens`, `completion_tokens` | `output_tokens` |
| `cache_read_input_tokens`, `cached_tokens`, `cache_hit_tokens` | `cache_read_tokens` |
| `cache_creation_input_tokens` | `cache_write_tokens` |
| `reasoning_tokens`, `reasoning_output_tokens` | `reasoning_tokens` |
| `costUSD`, `cost_usd` | `cost_usd_micros`, × 1,000,000 and rounded |
| `cache_miss_tokens`, `uncached_tokens` | nowhere — already inside `input_tokens` |

`input_tokens` + `output_tokens` is the spend; cache and reasoning are never added on top, they say
where part of it went. Where a harness folds reasoning into its completion count, `output_tokens`
keeps it folded and `reasoning_tokens` carries the split-out part beside it. The mapping is
approximate and deliberately so: exact per-model metering is the harness's job, this table's is one
shape every harness fits.

The worker normalizes exclusive cache counters from Claude Code and Pi into the full input total.
An unclassified total or remainder is
kept as approximate input rather than dropped. Every harness uses the same reporting path;
the [worker's mapping](../../worker/docs/playing-board.md) owns the adapter details.

**Money is micro-dollars, or NULL.** `cost_usd_micros` is what the reporter says the report cost,
in millionths of a dollar — an integer, so sums stay exact. NULL is "the harness said nothing",
and the store never prices a report itself: it owns no price table and wants none.

**No revision, no change event, no stored total.** A usage row is never updated — a correction is a
new row — so there is nothing `If-Match` could guard, and a token report must not bump the flow node
under an editor's keystrokes. Totals are summed at the read.
Like `runner.last_seen`, writes here move nothing else.

**Replays are safe.** The `id` is minted by the reporter, so a spool replay re-sends the same row
and the second insert is a no-op (`ON CONFLICT DO NOTHING`) rather than a double count.

**What is not here is in the runner.** Turns, transcripts and durations stay in the runner's
registry, where `V014` left them: this table says what a flow node spent, not what it did.

### Schema history and migration

`adapters/postgres/schema/V###__kebab-name.sql`, compiled into the binary, applied at startup, one
transaction each, recorded in `schema_migration` with a checksum.

**An applied migration is frozen**: startup compares the checksum of every script the ledger holds
and refuses to serve on a mismatch — even a changed comment. A database that ran `V001` and a binary
carrying a different `V001` do not disagree about a statement, they disagree about what the tables
are. Fix what a past migration did in a new one. It is the same rule, and the same file-naming, as
the content migrations in the repo root `migrations/`.

A session advisory lock is taken for the pass, so two instances starting together do not both apply
`V002`. `GET /schema` reports the ledger, because "which version is that instance on?" is a question
asked of a running service.

`V002` drops the foreign key from `flow_node.conversation_id` to `conversation(id)`. The chat a flow node
is played in is minted and kept by the hybridflow-runner's registry in worker — turns, transcripts
and the chat panel all still live there — and nothing registers those ids here, so the constraint refused every
play at its first turn. The column stays: it says which chat each flow node belongs to, as a reference
rather than a key, exactly like `run_id`.

`V003` files the managed agents: one `agent` row per named definition of what plays a flow node, and
a flow node naming one by id in its `settings.agent`. The harness and the model a turn runs on moved
from the flow node to the agent; the effort, the permission mode and the folder stayed the flow node's. There
is deliberately **no foreign key** between the two: a flow node naming an agent that has gone must still
open and say which agent it wanted, refused at its next play rather than at the delete. The change
log learns the `agent` scope with it, so the panel listing them is told rather than asking.

`V009` renames the original `task` table to `flow_node` to cover both work and control steps.
It also renames the tag table to `flow_node_tag`, the successor column to
`on_success_flow_node_id` and the change log's reference column and scope. Existing log entries
receive the new scope as well. The independent file-store migration
`V013__workflow-tasks-are-flow-nodes.js` made the equivalent change to workflow documents.

`V011` files the tasks: `task`, one row per flow node whose type is `ai` or `human`, taking
`body`, `agent`, `model`, `effort`, `permission`, `folder`, `settings_extra`, `conversation_id`,
`on_success_mode` and `on_success_compact` from `flow_node`. The change trigger uses the board
as the scope for those updates. The migration copies the task fields only for AI and Human
steps.

`V010` drops the columns: `board_column` goes whole, and with it `flow_node.column_id`,
`flow_node.rank`, the change log's `column_id` and the `column` scope — with the rows already in
the log under it deleted, since a scope outside the check would refuse every future write. A column
was a place to file a flow node and nothing more — not a queue, not a state, not an order — and the
editor shows one face, the canvas, where every card sits at the point somebody put it. With the
filing goes the ordering inside it: a rank said where a flow node sat among the flow nodes of its column, and
with no columns there is nothing to sit among.

`V014` drops the conversations: `conversation` and `transcript_record` go whole, with the two
functions that announced their changes and the change log's `conversation_id`, `conversation` and
`transcript` — the rows already in the log under those scopes deleted, for the reason `V010`
gives. V001 filed the chats here and `V002` is where that stopped being true in anything but the
schema: turns run in the hybridflow-runner, whose registry mints the ids and keeps the transcripts, and
nothing ever registered them here. `task.conversation_id` stays: it names a chat of that registry,
a reference rather than a key.

`V020` introduces workflow groups. A flow node stores membership in `flow_node.workflow_id`.
Deleting a workflow ungroups its flow nodes. Grouping a flow node produces a flow node change event.

`V021` files the spend: `task_usage`, one row per usage report on an AI flow node — the run, the model
slug as said, five token columns, a micro-dollar cost or NULL, and an `extra` the service carries
the way it carries `settings_extra`. The key names `task`, so a Shutdown and a Scheduler cannot
hold one; there is no trigger and no revision, so a report moves nothing but its own row.

`V023` adds the parallel gateway with type value `gateway`. It creates `flow_node_successor`
with one row per outgoing branch in list order. Other types still use the original successor
column. Both branch foreign keys use `ON DELETE CASCADE` so deleting either endpoint removes
its branch links. Both are `DEFERRABLE` so a paste can insert the parallel gateway and its
successors in the same batch.

### V024 — Scheduler duration

Adds nullable `duration` for Scheduler flow nodes. A database check keeps `duration` and
`scheduled_at` mutually exclusive. Setting a nonempty alternative clears the other atomically.
The runner counts a positive duration from entering the Scheduler; existing date-time schedules
retain their local wall-clock interpretation. Scheduler Play and Stop are available on the board.

### V026 — Agent selection description

Adds `agent.description`, empty for existing agents. It explains when to choose an agent for a
task and is returned by the agents API and MCP tools. Dashboard edits it separately from standing
instructions and shows it in agent choices. The runner reads only execution fields from an agent
response, so the description is never added to a turn's prompt or system instructions.

### V027 — Worker execution profile references

Adds `agent.profile_id` and accepts the `pi` harness. The profile ID stays readable in
hybridflow-store when the worker or its profile is unavailable. The executing worker owns
the credentials and adapter catalogues.

### V028 — Agent publications and archives

Adds `agent.archived` and `agent_version`. Each publication stores the complete configuration as
JSON under `(agent_id, version)`; a database trigger rejects updates and deletes. Publication
serializes on the agent row and advances its revision. Existing definitions become publication 1.
Published agents retain their history and are archived rather than deleted. The runner captures
the latest publication when creating a task conversation; see the
[publication contract](/docs/solution-design/agentic-resources.md).

### V030 — Change event subtypes

Moves subject identifiers from `change_event` into event subtype tables and exposes the flat
view used by the feed. Event sequences and the sequence generator are preserved.

The migration locks event-producing tables and the event log, backfills the subtypes, replaces
the recording functions, removes the identifier columns from the base and creates the flat feed
view in one transaction. Deferred constraints validate the hierarchy for both migrated history
and subsequent writes. Earlier migrations and their checksums remain unchanged. Startup applies
V030 before serving requests; an older binary cannot serve the resulting schema.

### V031 — Flow node connections

Moves every single successor into `flow_node_successor` and removes the scalar column from
`flow_node`. The migration preserves existing links, including legacy joins that the runner
refuses to start until repaired. Board editing is responsible for inserting a parallel gateway
or choosing which predecessor to keep.

Deferred constraints validate cardinality, same-board targets, self-links and display flow nodes.
A transaction lock per board serializes topology writes so concurrent writers cannot give a task
two predecessors. Batch creation defers checks until all flow nodes exist. Deleting a target removes
its links and records updates on surviving predecessors. The service also checks connection
changes in domain code, allowing legacy links to be removed without repairing unrelated chains.

## Structured outputs (V033)

`flow_node.output_type` names a JSON Schema value from any board. `output` is nullable JSONB,
written with the completion status under the run claim and cleared by a new claim. These
fields belong to the flow node so Schedulers and parallel gateways can pass data without a task row.
The [structured task data design](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/structured-task-data.md) defines
export validation, prompt interpolation and the missing-reference behavior.

V063 adds a nullable `ui_schema` JSONB object to JSON Schema value cards. The card and
schema catalogue APIs expose it as `uiSchema`. A patch containing `"uiSchema": null`
clears the presentation. Referencing values and tasks keep their schema card ID, and the
runner validates outputs against the card's `value`.

V064 adds `board.link_style`, with `curves` as the default for existing and new boards.

### V036 — Git/APM resources and execution provenance

Creates `task_execution` with an update-rejecting trigger. Each row fixes the agent Git
commit and resolved harness, model, effort, runner and profile configuration before spawn.
The migration removes archived tasks and retires SQL agent configuration and publication
tables. The hosting assembly validates its Git baseline before this migration runs.

### V038 — Agent and harness selection

`task.harness`, `task.model` and `task.profile_id` record the harness choice. Older flow nodes that name
a harness in `task.agent` read its model from `task.model`.

### V039 — Flow node dimensions

`flow_node.size_w` and `size_h` keep the dimensions a person
dragged a selected card's edges to. The height is nullable: a card whose height nobody dragged
keeps growing with its wrapped text, and clearing the height restores that.

### V040 — Exclusive gateway

The `exclusive-gateway` flow node can link several successors. Each `flow_node_route` row stores one
CEL condition at an ordinal. The foreign key to `flow_node_successor` removes routes when their
link is deleted.

### V041 — Bitbucket PR Status

The migration added a PR identifier and target state to Bitbucket PR Status flow nodes.

### V042 — Bitbucket Commit Status

The migration added a commit identifier and target build state to Bitbucket Commit Status flow nodes.

### V043 — Limiter

A limiter has at most two ordered successors and at most one predecessor. Its remaining count
is between zero and its configured maximum. Creating a limiter starts it at the maximum.
Board archives can restore both counts.

A pass requires a live first successor and selects it when the count is positive. At zero it
selects the second successor if configured or returns an empty `successor` to end the branch.
The store writes the resulting count, status and any output against the supplied flow node
revision. A repeated request at the same revision conflicts.

### V049 — Exclusive gateway joins

The deferred connection check accepts multiple incoming links on an exclusive gateway. An
existing exclusive gateway can receive additional predecessors as soon as the migration runs.

### V054 and V055 — Reuse board flow nodes

`task.multi_part_template` marks descriptions that use a TemplateLang collection. Dashboard
fills templates when the user chooses **Instantiate here** with copied flow nodes or a workflow.

[V055](../adapters/postgres/schema/V055__reuse-board-cards.sql) converts stored reusable
definitions to draft flow nodes and workflows during startup. It preserves the latest wording,
group membership, placement, and valid connections. It records usage notes as Note flow nodes and
uses exclusive gateways for converging connections.

### V058 — Task conversations

Each row in `task_conversation` links a task to a conversation in the worker registry.
The composite primary key makes membership unique per task. A partial unique index allows at
most one primary conversation per task. A task can have secondary conversations with its primary
unset. V058 copies each populated `task.conversation_id` into a primary link before dropping the
column. Task execution records retain the conversation used for each historical turn.

### V059 — Board and workflow descriptions

Each board and workflow stores a short `description` alongside its name. Existing rows get
an empty string. Search matches the description case-insensitively and includes it in the
result so an agent can see why a board or workflow matched.

### V074 — Workflow transfers

Workflow membership references the workflow ID and board ID. The deferred foreign key lets one
transaction change the board of a workflow and all its members. The change feed records their
departure for the source board and their updated revisions for the destination.
[V074 migration](../adapters/postgres/schema/V074__move-workflows-between-boards.sql)

### V075 — Board defaults and conversations

`board.ai_defaults` holds the optional AI settings as JSONB. Existing boards start with
an empty object. Each `board_conversation` row links one conversation to a board.
A partial unique index allows at most one primary per board. Membership changes advance
the board revision. Deleting a board cascades to its links and leaves the transcripts in worker.
[V075 migration](../adapters/postgres/schema/V075__board-conversations.sql)

### V076 — Hybrid tasks

`flow_node.type` accepts `hybrid`. Hybrid and Human tasks use the same `task` fields and
manual output writes. Existing rows keep their types.
[V076 migration](../adapters/postgres/schema/V076__hybrid-task.sql)

### V077 — Retire Bitbucket flow nodes

The migration deletes both Bitbucket status node types, including archived nodes, and drops
their four configuration columns. Cascades remove their links and routes. A limiter whose
**Passes left** link led to a removed node loses its **No passes left** link as well, so playback
cannot switch to that branch early. Boards and workflows keep their other nodes. Board and
workflow clipboard imports omit retired nodes and their connections.
[V077 migration](../adapters/postgres/schema/V077__retire-bitbucket-flow-nodes.sql)

### V078 — End event

`flow_node.type` accepts `end` with at most one incoming link and no outgoing links.
The `delete_workflow_folder` column defaults to false and only End can set it to true.
[V078 migration](../adapters/postgres/schema/V078__end-event.sql)

### V079 — Task card display

`board.show_statuses` and `board.show_agents` are boolean columns that default to
`true`. Existing boards receive those defaults when the migration runs.
[V079 migration](../adapters/postgres/schema/V079__board-card-display.sql)

### V080 — Active flow node connections

The `live_flow_node_successor` view excludes links to and from archived nodes. A limiter's
exit stays inactive while its required first target is archived. Connection limits and
parallel gateway waits use this view. The migration keeps every stored link. Restoring a
node takes the same board lock as a connection edit and checks reactivated links at commit.
[V080 migration](../adapters/postgres/schema/V080__live-flow-node-connections.sql)

### V081 — Flow node input types

`flow_node.input_type` holds the expected JSON Schema Value ID from any board. Existing
nodes start with an empty input type and retain their output type and result. A partial
index covers nonempty input types for checks before retyping a schema.
[V081 migration](../adapters/postgres/schema/V081__flow-node-input-type.sql)

### V082 — Recurring Schedulers

The `flow_node.scheduled_at` check also accepts daily, weekly and monthly local times.
Existing one-time values and references need no conversion. The worker owns the timer.
The store keeps the run claim while recording each successful occurrence.
[V082 migration](../adapters/postgres/schema/V082__recurring-schedulers.sql)

### V083 — Kiao Ready

A `kiao-ready` flow node accepts no predecessor and at most one successor.
`flow_node.kiao_ready_enabled` defaults to false. Only this type can set it to true.
Changing the type clears the flag. The store checks it again when claiming the event.
[V083 migration](../adapters/postgres/schema/V083__kiao-ready.sql)

### V084 — Kiao Ready runner

`flow_node.kiao_ready_runner` holds the selected runner ID for a `kiao-ready` event.
NULL permits execution on every worker and keeps existing events unrestricted. The API
exposes this value as `settings.runner` without creating a task. V088 extends the supported types. As with `task.runner`, deleting a runner preserves the ID on existing cards.
[V084 migration](../adapters/postgres/schema/V084__kiao-ready-runner.sql)

### V085 — Output schema links

`board.show_schema_links` defaults to `true` for new and existing boards. The flag
controls the display of dotted lines independently of the stored flow node types.
[V085 migration](../adapters/postgres/schema/V085__board-schema-links.sql)

### V086 — Call tasks

A `call` flow node stores its description in `task.body` and the optional `call` object in
`flow_node.call_options`. The service checks a newly selected start ID against the creation
batch or an active board. A call can be saved without a target. The event ID stays separate
from successor links so it can reference another board. Copying both nodes remaps the ID.
Changing the task to another type clears the options.
[V086 migration](../adapters/postgres/schema/V086__call-task.sql)

### V087 — Flow node audit log

`flow_node.audit_log` is non-null text with an empty default. The row trigger prepends
an entry in the same update that changes `status`. The status and its audit entry therefore
commit together. The trigger uses the database clock at the update.
[V087 migration](../adapters/postgres/schema/V087__flow-node-audit-log.sql)

### V088 — Runner assignments on automatic cards

Start, Scheduler and Script share `flow_node.kiao_ready_runner` with Kiao Ready.
The migration widens the type constraint and preserves all existing selections.
AI keeps its assignment in `task.runner`. Both map to `settings.runner` in the API.
An empty assignment inherits the current worker during playback. A claim checks
the saved selection against the claimant's runner ID under the flow node lock.
[V088 migration](../adapters/postgres/schema/V088__automatic-node-runners.sql)

### V089 — Repeatable flow nodes

`flow_node.repeatable` defaults to false. The store sets it to true for fixed
repeatable types. The migration moves their legacy terminal statuses to Ready and
preserves the sequence and output for previous successes. This backfill keeps existing
revisions and histories. A successful play writes
the status and completion sequence together. A recurring Scheduler records each
occurrence and retains its claim while Ready. The `execution_chat` column holds the
most recent linked execution conversation for a repeatable AI task. The store
checks its secondary membership when resolving a retry.
[V089 migration](../adapters/postgres/schema/V089__repeatable-flow-nodes.sql)
