---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Structured task data

An AI or Human task can name a JSON Schema value as its `outputType`. The value can belong to any
board. `GET /schema-values` lists available schema values with their board names; the worker
proxies the catalogue and MCP exposes it as `board_schema_values`. An empty `outputType`
disables export.

The runner reads and compiles the selected schema at the start of the task. Its prompt asks the
agent to include exactly one fenced `output` block with matching JSON in the final message when
completing the task successfully. The block has this form.

````markdown
```output
{
  "message": "hello"
}
```
````

Only the final response block is read for export. Earlier progress messages and tool results
cannot supply it. Missing, incomplete, duplicate, invalid JSON or schema-invalid exports mark
the task as an error and stop its chain. Only tasks completing with `done` export data.
Untyped tasks retain ordinary completion behavior. Schemas default to draft 2020-12; supported
explicit drafts and local `$ref` definitions work without fetching files or network resources.

The runner supplies the validated JSON to the store's `/played` call. PostgreSQL writes the
`output` and completion status in the same conditional update that releases the run's claim.
A late completion from another run cannot replace it. A new claim clears a previous output;
changing the node type or output schema clears it too. The worker's spool preserves exports
with completion records and exposes the same result in its cached board during an outage.

Successors receive data independently of conversation handover or compaction. Before sending
an AI task, the runner replaces placeholders in its description, title fallback and success
criteria:

| Placeholder | Result |
| --- | --- |
| `{{input.message}}` | The predecessor's `message` string. |
| `{{input.person.name}}` | A nested property. |
| `{{input.items.0}}` | An array element. |
| `{{input}}` | The whole JSON value. |

Strings are inserted directly; other values use JSON syntax. Replacement is one pass, so
placeholder-like text in a received string stays data. Missing input or a missing field marks
the task as an error before spending a turn. Only outputs from completed, visible predecessors
are read. A task played directly can use its predecessor's last successful output.

A Scheduler or Bitbucket status event takes its predecessor's output when it starts waiting
and forwards that value on success. An exclusive gateway takes the output from the predecessor
that activated it and forwards that value to the selected successor. A direct Play on an exclusive
gateway uses the most recently completed predecessor. A limiter forwards its input to the selected
successor.

A parallel gateway with one predecessor forwards that predecessor's result unchanged. With
several predecessors, it produces an output when at least one has exported a value. Each outgoing
branch receives the same array in board order, with `null` for each predecessor with no export.
A successor can read `{{input.0.message}}`.

## Roles

The store keeps a Role flow node's title, board-local `roleId`, optional `description` and ordered `people` text lines.
The flow node has its own stable UUID. PostgreSQL allows one active Role flow node per nonempty role ID
on each board. The runner resolves `{{role.ID}}` from the current board snapshot in the same
pass as input and workflow references, joining people with a comma and a space. Exclusive
gateways bind the same strings to the CEL `role` map. Dashboard uses the same lookup on the
canvas and in the task panels.

## Context groups

Board and workflow each own a JSON object, a destination folder and source references.
The runner builds the scope from the board and the flow node's optional workflow membership.
`board` and `workflow` select a group. `context` resolves each top-level key in the nearest
group defining it, including JSON null. Each scope exposes its own `id` and `name`.
Group values are evaluated in their defining scope. A reference occupying a whole value
preserves its JSON type, and a cycle fails resolution. The same scopes serve task fields,
display text and exclusive gateway conditions. [Folder preparation and examples](../../../../exchange/dashboard/src/plugins/hybridflow/README/workflows.md)

A `currentWokflow.<field>` fence in the AI task description stages a value that its prompt can
use immediately. Fences in the final assistant message add or overwrite staged fields. On `done`,
the runner sends the merged field updates and the workflow ID with the completion. The store
atomically merges them with the workflow's existing values and records the flow node's status and
output. The transaction checks the flow node's claim and workflow membership.

Concurrent completions can update different fields in the same workflow. The later committed
update wins for a shared field. The worker's spool queues the workflow update with the
completion and makes it visible in its cached board during an outage. Each workflow keeps its
initial and updated values across plays.

Dashboard edits `outputType` in both task editors and displays the last exported JSON. The
description on the board keeps its placeholders; interpolation changes only the sent prompt.
Deleting a referenced schema leaves its id on the task, making the missing type visible and
refusing its next play. A schema used by an output cannot be retyped as an ordinary value.

A Human task whose predecessor finishes is set to `todo` (label: To do). A Human task in
`todo` or `running` (label: In progress) shows a Work button. It opens the WorkOnTask panel
on the central area stack: description, success criteria, and an editor for the output.
Opening the panel from `todo` sets the task to `running`. With an `outputType`, the editor
is JSON and Submit requires JSON matching the schema. Without one, the editor is raw text
and the output is stored as a JSON string. Submit sets the task to `done`, stores the
output, and sets a Human successor to `todo`. A successor task reads the output with the
placeholders above, as it reads an AI task output.
