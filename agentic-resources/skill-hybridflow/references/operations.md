---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Board operations

Read before changing a board through either MCP or HTTP. Field details are in [cards](cards.md);
HTTP connection setup and request envelopes are in [api-curl](api-curl.md).

## Identity and discovery

Use `hybridflow_search` to match a board, workflow or card. For a list of board names use `board_list`. Search matches board and workflow descriptions and returns them with the board slug in `board`. Write a short description of the purpose using `description` on create or patch. Board listings return `slug` and `id`;
both are accepted. The name and public ID (slug) can change independently. If the requested board
is missing, report the available boards rather than silently choosing or creating a similar one.
Board names must be free when creating or renaming.

Use `board_get(view="outline")` for topology and revision checks. A full snapshot returns `board`, `flowNodes`, `workflows` and a change `cursor`. Use these actual ids, revisions and positions.
`board_get_card` is a smaller refresh when the card id is already known. Card ids are
stable UUIDs. Use local batch keys for internal links. Supply UUIDs directly when an integration already holds them.

## Open and share a Hybridflow link

- **Board** — `[Release](/hybridflow/boards/release)` opens Board. Read it with
  `board_get(handle="/hybridflow/boards/release", view="outline")`.
- **Flow node** — `[Review](/hybridflow/boards/release/flow-nodes/2a4ea33a-7f31-4049-b68f-48b7f21c205e)`
  opens Board and Flow node. Use the complete destination as `id` in `board_get_card`,
  `board_patch_card`, `board_check_card` or `run_start`. A bare node ID still needs a board handle.

Reuse the returned `link` verbatim. It uses the current slug and omits the web origin and
Dashboard mount point. After a public ID change, look up the board again. A DCMS link such
as `/boards/release/` identifies an attachment folder. Use Hybridflow tools to read the board.

## Write only the intended change

Patches name the fields to change; omitted fields stay unchanged. Unknown card fields and unknown
nested configuration fields are refused. Never copy a whole read response into a write: it includes
read-only fields. Preserve supported extension settings under `settings.extra`.

| Supplied field | Update behavior |
|---|---|
| `settings`, `tags`, `criteria`, `onSuccess` | Whole replacement. Read the current value, change what is needed, and preserve its other entries. |
| `onSuccess.flowNodes` | Whole list when patching `onSuccess`. The link-only operation adds a branch for gateways and limiters and replaces a Script's single successor. |
| `routes` | Whole route list for an exclusive gateway or script. Send `[]` to clear it. |
| `clearSpot: true` | Clear a card position. |
| `clearComplexity: true` | Clear a task estimate. |
| `workflow: ""` | Ungroup the card. |
| `inputType: ""`, `outputType: ""` | Clear the selected schema. On a forwarding node either field clears both. Changing a task’s output type clears its result. |

Make a write derived from a read conditional on that object's revision: `ifMatch` in MCP,
`If-Match` in HTTP. A `409` requires a new read and a fresh decision; it can indicate either a
changed revision or an object held by a run. Do not retry the stale payload blindly. The link-only
and bulk-delete operations have no revision argument; read back their results when concurrent
changes matter.

Distinguish a failed call from an uncertain result. After a timeout or broken connection during
a write, inspect the current state before retrying, especially for creation and instantiation.
MCP and HTTP reach the same state; switching transport does not resolve a domain error.

## Preserve execution ownership and authored work

- Configure AI, Human, Hybrid and Script cards in `draft`. Use `blocked` on AI, Human or Hybrid
  tasks with an external dependency and offer complete cards
  as `ready`. `todo` identifies a Human task awaiting work. See [card states](cards.md#status-and-chat).
- Leave `run`, `chat`, `executionChat`, successful `output` and the held states `running` and `waiting-refresh`
  to execution. Human work can also enter `running` through Dashboard's WorkOnTask panel.
- Start execution with `run_start`. Control and inspect the resulting run through the worker. [Run lifecycle](execution/runs.md)
- A type change can discard fields the new type does not support. In particular, converting a
  task to a control card loses its description and criteria. Establish that this loss is intended
  before replacing authored work; use a separate card when both meanings are needed.

## Verify the result

Read the changed board or objects back. Check task settings, success criteria, link cardinality
and intended grouping. Before declaring a chain ready, trace each required result from its
producer to its consumer: schema ids resolve, consumer fields exist, and Human steps, waits and
joins preserve the required information. State the important handoffs in the completion report,
or briefly explain why the tasks have no result dependencies.

For archiving or permanent removal, read [lifecycle operations](operations/lifecycle.md).
For change feeds, usage and the migration ledger, read [observation](operations/observation.md).

## Author a connected graph in one call

Use a unique local `key` for each new node referenced in the batch. Write `@key` in a successor, route target, `valueType`, `inputType` or `outputType`. Use real UUIDs for existing objects. The MCP maps local names to UUIDs before calling the store. Over HTTP, use explicit UUIDs directly.

```json
{"handle":"reviews","compact":true,"flowNodes":[
  {"key":"start","type":"start","title":"Begin","onSuccess":{"flowNode":"@wait"}},
  {"key":"wait","type":"scheduler","title":"Wait for indexing","duration":"30s","onSuccess":{"flowNode":"@review"}},
  {"key":"review","type":"human","title":"Review index","body":"Check the indexed documents and record your decision."}
]}
```

`validateOnly:true` checks configuration, references and connection limits without inserting cards. The write rechecks the current board. A successful write with `compact:true` returns the card IDs, revisions and the key mapping.

Classification folders organize the board list. `board_folders` lists, creates, renames and deletes them. Supply `folderId` on board creation or patch to move a board. The separate `boardFolder` is a DCMS working folder prepared by Start.
