---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Dashboard — board UI solution design

Part of the [Dashboard solution design](../../README.md). See the
[interaction design](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md)
for cross-container boundaries and the [board guide](README.md) for the shared format.

## Routes and panel lifetime

`/hybridflow/boards/<slug>` opens a board in the movable **Board** panel.
`/hybridflow/boards` opens its list.
The **Boards** tab lists boards beside the document. Board routes keep Document mounted,
and document navigation retains the board, selection and controls in app-lifetime providers.
The rename dialog edits the title and the public ID used in the URL. It previews an ID generated
from the title by default. Uncheck generation to edit the ID or keep the current one. On an open
board, changing the ID updates the browser URL in place and keeps the canvas and selection.
Reads and queued edits use the internal board ID once the board is loaded.

Both lists show expandable folders with indented board rows and the status icon after each board name.
The tab bar holds the create and reload controls. The list background opens a context menu for
top-level creation, clipboard paste, JSON import and archived flow node CSV export.
The **Board settings** tab strip lets the user set the board status using the same choices and colors
as the flow node editor. Opening either [status menu](../../../src/plugins/hybridflow/components/StatusMenu.tsx)
moves focus into the menu so the button's tooltip clears the first choices.
New and existing boards default to Ready. Changing the status requires an explicit edit to the board.
The adjacent link-style menu shows the current route as a single icon. Its choices pair a route glyph with its full name and patch the same board. The canvas
reads `linkStyle` from its summary and redraws each visible successor as an SVG path. Both routed
styles rank ports by direction and branch order. They score paths for card intersections before
length and turns. A local orthogonal search can supply a rounded detour around obstacles.
Symbol outlines, controls and captions are measured in canvas coordinates.

**Board settings → Options → Cards and links** writes each checkbox through the board
settings queue. The canvas reads the saved board summary to refresh task labels,
status colors and output schema links. When `showSchemaLinks` is false, the scene skips routing the
dotted lines and excludes them from its bounds. Arrow routing and type checks still run.
All three controls work with conversations disabled. Board downloads and clipboard
copies preserve the preferences.

The canvas and [Markdown illustrations](../../kit/board-drawing.md) share placement, shapes,
workflow bounds, routes and branch labels. **Copy visible board as Markdown** captures visible
card dimensions at board scale. The copy contains drawing fields and resolved text only.

An exclusive gateway or limiter can name each outgoing arrow in `branchLabels`, keyed by
successor ID. The canvas supplies `>0` and `0` for unlabelled limiter exits in branch order.
Keep labels clear of cards, workflow headings, other labels and strokes after
moves, resizes and link style changes.

The **Input type** and **Output type** selectors share the schema catalogue and follow the
[flow node type rules](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/structured-task-data.md).
For each successor, the canvas compares the source's `outputType` with the target's
`inputType`. Two different, nonempty IDs give the path and arrowhead the error colour in
every link style. Hover or focus the arrow for an explanation. This comparison also
works when the selected schema cards belong to other boards.

For an AI task, the card distinguishes **pending input** from a missing reference. Before
the predecessor finishes, [the input check](../../../src/plugins/hybridflow/inputContract.ts)
uses its output schema if the task's input type is unset or matches. It follows local
`$ref` definitions, requires each object key in `required` and checks array positions against
`minItems`. The canvas shares one catalogue lookup for schemas on other boards.
Pending input keeps direct **Play** hidden. The card still checks the remaining references
and leaves placeholders visible until the predecessor supplies the actual result.

The drawing engine connects an arrow to its source's **output schema** when that
JSON Schema card is visible. After placing arrows and labels,
[`routeSchemaLinks`](../../../src/kit/board-drawing/linkRouting/schemaLinks.ts) samples
the actual arrow by distance along its path. It gives each dotted line a junction clear
of the arrowhead where space permits. The two routed styles spread departures from a
shared schema and use the successor router to approach the arrow across its stroke.
Cards, workflow headings and branch labels take priority. Where routes compete for
space, the router penalizes overlapping strokes more heavily than crossings.
The canvas includes these paths in its bounds. They add no successors or stored links.

**Board settings** and **Workflow** share the editor for context groups. When several
conversations are linked, board and task controls use the same menu. New conversations
and AI tasks inherit the board's `aiDefaults`. Prompt for a missing agent or harness
before starting the conversation. Keep the overflow button accessible alongside
context actions and layout switches. [Conversation filtering](conversations.md)

Right-click a board to download, rename, move or delete it. In the **Board settings** panel, the pencil beside the board name edits its name and public ID in place. Right-click a folder to create a board in it,
rename it or delete it.
Shift+F10 opens the menu on a focused row, and a long press opens it on touch screens. Folder
expansion is saved in Dashboard's server-side view state by screen size, as in File tree.
[Folder storage](/operation/hybridflow-store/docs/schema.md)

Opening any card sets `/hybridflow/boards/<slug>/flow-nodes/<id>` under the Dashboard mount.
The route selects the board, checks the node belongs to it and reveals **Flow node**.
A missing or archived node leaves the board open with a warning. The route resolves an internal
board ID from a terminal or conversation to the public slug in place. Navigating between nodes
reuses the canvas and change subscription. Back and Forward restore the selected node.
If both tabs share an area, Dashboard moves Flow node to a side area so both are visible.

In **Flow node → Options**, key each stateful section by its role and node ID.
This keeps its local UI attached to the selected node and gives sibling sections
distinct React identities when a task edit rerenders the panel. Selecting an agent,
model and effort closes the picker and updates the task settings together. Closing it
with the cross leaves the task settings intact.

`DashboardPlugin.appRoutes` declares prefixes before file-path resolution. An optional `panel`
identifies the tab to reveal; its route renderer selects panel content beside the document.
Routes without a panel replace the document view. core knows the prefix, renderer and
panel ID without knowing board semantics.

Board template forms use the **Board host's stack**. Search and
Git diffs use the Document host. Moving the tab or changing document types preserves board
state; see [central stacks](../../core/dashboard-ui/central-area.md).

The **Work on this task** panel publishes its own zoom control in the Board strip. Zoom
applies to the instructions, criteria and output editor. Submit stays at the panel's normal
size. Closing a panel restores the controls belonging to the panel below it.

## Writes and synchronization

A gesture pairs a pure local operation (`boardOps.ts`) with its specific service call
(`boardWrites.ts`). Do not infer requests by diffing snapshots or replace the entire board:
concurrent edits could become unintended delete/create operations.

Human submission awaits the queued write of output and `done` before advancing. A human
successor becomes `todo`; a ready, runnable successor starts a named chain through Hybridflow’s runner.
An unsuccessful save keeps the form and output available for retry. The runner reads saved
predecessor output when rendering the successor's `{{input}}` placeholders.

`useBoardSync` holds a watch request until the service reports changes, then three-way merges
incoming state via `mergeBoardContent`. Stable IDs keep execution updates and local edits
independent. Each edited field keeps its full local value until the watch reaches the revision
returned by its latest PATCH. A concurrent edit to another sentence in the same field can
therefore be lost. The editor keeps the spelling the user typed when the store only normalized
it, such as trimming a workflow name. A later change to the same field from another writer
appears in the editor. The browser mints IDs when creating or pasting individual flow nodes.

The **Audit log** tab reads the [status history](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md#flow-node-status-history)
for the selected node and formats each timestamp in the browser's local time zone.
It reloads the log when the board watch reports a new revision for that node.
Board snapshots carry only the revision needed for that refresh.

`FlowNodeEditingProvider` shows the **latest description** immediately with `useOptimistic`.
It ties the draft to the task ID until React renders the corresponding board update. A board
refresh between keystrokes can then update the title without replacing the draft or moving
the caret. A pause of one second groups successive keystrokes into a single PATCH.
Pending writes retain their board and task IDs. The queue flushes the description before
another board write or before playing a task.

## Interactive mode

`BoardControlsProvider` keeps the instructions dialog open across toolbar layout changes.
`InteractiveBoardDialog` waits for local writes and reads the board by ID. It uses the
primary conversation's existing agent and settings. When creating a conversation, it
prefills `AISettingsEditor` from `aiDefaults`. A direct link initially adds a secondary
conversation, so the dialog promotes it with the board revision only if the primary slot
is still empty. A conflicting choice stops activation.

`HybridflowProvider` owns the session for this open board and primary conversation.
`interactive/boardEvents.ts` compares the input and output of each successful local
gesture. The board watch also receives edits from the agent and other clients, so using
it to trigger prompts could start a feedback loop. The watch still updates the canvas.
Automatic placement of unpositioned cards is silent.

The first prompt contains the instructions, the board link, a Hybridflow MCP and skill
reference, and a JSON object with `protocol: "hybridflow.interactive/v1"`, `type: "snapshot"`
and the fields of `BoardDetailDto`. It tells the agent to track the board from the snapshot,
automatic updates from this tab and its own edits, and to skip routine reads before writing.
Later prompts are JSON objects with the same protocol,
`type: "events"`, `boardId` and an `events` array. Each entry has a `type` and these fields.

| Type | Fields | Delivery |
| --- | --- | --- |
| `node.created` | `node` with its ID and current fields | Deselecting the card includes edits made since creation. |
| `node.updated` | `nodeId`, `changes` keyed by field name | Deselecting sends the first `before` and last `after` for each changed field, including `spot` and `size`. Omitted values mean unset. Reverted edits disappear. |
| `node.deleted`, `node.archived` | `nodeId` | A successful delete or archive supersedes buffered edits to this card. |
| `link.created` | `from` and `to` node IDs | Each new successor is eligible as soon as the link is saved. |

Unselected cards are already eligible. The buffer waits for pending writes and one
second of inactivity. `interactive/boardSession.ts` sends one ordinary prompt at a time,
waiting for the conversation registry to report that the turn and any pending form
have finished. Automatic prompts bypass the offline queue and browser sharing. If a frame
would exceed the worker's 1 MiB limit, Dashboard uploads the JSON through the conversation
attachment service and keeps the instructions in the prompt. After the upload it checks
again that the session is active and the conversation is free.
The session stops on board close, a primary change, conversation removal or archival,
a failed turn, an upload failure, a disconnect or instructions too long for a frame.
Stopping clears unsent changes and leaves any running turn alone.

## Call tasks

**New Call task** opens the start event selector in **Spec**. The selector combines the
open board's current nodes with paginated search results for Start and Kiao Ready on other
boards. It stores only the event ID. If search fails, local choices remain available and
**Retry** refreshes the list. **Value to pass** and **Wait for the called chain** update
the same `call` object. A copy keeps its external reference or uses the new event ID when
both nodes are copied. The canvas draws only the local successor link.

## Runner selection

Start, Scheduler, Script, Kiao Ready and AI share the Runner selector. It writes the
registered ID to `settings.runner` and preserves other settings. **Current runner** leaves
the ID empty. Kiao Ready uses **All runners** for the automatic startup case. Play opens
Chain runs for assigned cards. Read `runnerId` from each run and script attempt, resolving
names from the runner catalogue. A remote terminal or chat belongs to its executing worker.
[Operator guide](/docs/user-manual/hybridflow/playing-flow-nodes.md)

After confirmation, Dashboard shows **In progress** on the task card and disables Play
while it saves pending edits and waits for the runner to accept the launch. The run provider
tracks pending requests by board and node. Either the run update or the successful HTTP reply
provides the run ID for **Stop**. A failed save or refused launch releases the control.
The worker owns the saved task status.

## Kiao Ready

**New Kiao Ready** creates a disabled start event. **Enable Kiao Ready** writes the boolean
`enabled`, including an explicit `false` when cleared. Only the worker handles startup.
The canvas and exported diagrams show a filled lightning bolt when enabled and a crossed-out
bolt with a dashed ring when disabled. The **Runner** selector stores a single ID in
`settings.runner`. Clearing the selector sends `settings: {}` and restores **All runners**.
Copies and imports preserve activation unless they drop a missing runner. In that case,
they disable the event so that a copy cannot start on additional machines.

## Scheduler timing

The timing editor offers a duration, local date and time, date and time reference, or a
daily, weekly or monthly rule. It keeps an unfinished day or time selection in the panel.
A complete recurring rule travels in `at` through edits, copies and board archives.
While the store reports a claim, the editor disables timing changes and the card hides
Play even after the first completion. The Stop control and runs list show the next
trigger from the worker's `retryAt`. Closing the board leaves the worker's timer active.
After a one-time wait is interrupted, its card offers Play to start a fresh wait.

## Connection limits and interchange

| Node kind | Predecessors | Successors |
| --- | --- | --- |
| Start or Kiao Ready | None | At most one |
| Task or Scheduler | At most one | At most one |
| End or Shutdown | At most one | None |
| Parallel gateway | Several | Several |
| Exclusive gateway | Several | Several |
| Limiter | At most one | At most two, in branch order |
| Note or Value | None | None |

Dragging, selectors and cloning can add an incoming link to either gateway type. The End panel
patches `deleteWorkflowFolder` from its **Delete workflow folder** checkbox. Copies and archives
carry that option.
Before Play, UI and runner
validate the live connected component and name an invalid node; independent chains remain
playable. The runner also validates restarts and resumes. The store and Dashboard exclude archived
nodes and their links from the active graph. Optimistic edits apply the same rule immediately.
A new predecessor can link to a task as soon as the previous predecessor is archived.

Board archives store scalar successor IDs for tasks and Schedulers, branch lists for gateways
and limiters, and ordered `routes` for exclusive gateways. A parallel gateway keeps the `gateway`
type value. Limiter archives retain both counts and branch order. AI chat actions carry explicit
continuation modes. Imports validate connection limits before creating a board.

## Store files and geometry

Boards are database records. When saving a pasted image as a file, the task description editor
defaults to `/tmp/` and inserts a DCMS link. The board note editor defaults to the board's handle
folder, such as `/boards/major/`.

Archiving updates a node's boolean flag. Delete and Archive share the card menu confirmation.
The linked-session confirmations run after the board write succeeds. They use the targeted
nodes’ conversation references and match script terminals by board ID and node ID.

Workflow rectangles derive bounds from member positions ([workflow bounds](../../../src/kit/board-drawing/workflowBounds.ts)), with padding
and label space. Dragging a rectangle moves its members through the same spot operation as
node dragging. Clicking its background opens the Workflow panel. Empty or entirely hidden
membership draws nothing; removing the final member removes the empty workflow.

Dashboard serializes the loaded workflow and its members when copying to the clipboard.
Agents get the same format from hybridflow-store. Both paste through the store, which
remaps references and commits the new group and members together. Dashboard refreshes the
board after that write.

The workflow frame's **Move to...** command reuses the card menu's board catalogue. Dashboard
queues the transfer after pending board edits and refreshes the source on success. The store
moves the workflow and its members in one transaction and publishes changes for both boards.
[Hybridflow store API](/operation/hybridflow-store/docs/README.md)

`FlowNodeCard` uses one title layout for Human, AI, Hybrid and Call tasks, scripts and values.
The type icon sits beside the first line. Wrapped lines use the full title width below the icon.
`HybridTaskGlyph` overlays the Human and AI icons in a single 1em square and clips each to
one half. The card and the creation and conversion menus share this glyph.

A selected card draws four edge handles. Dragging one resizes the card through the same
field-level write as any other edit: the width from a side, the height from the top or bottom.
A left or top edge moves the spot so the opposite edge stays fixed. `cardSizeOf` clamps a stored
size to the type's minimum. Dashboard and store tests check these limits against the
[shared minimum dimensions](/testdata/hybridflow/card-minima.json). The store test also checks
that the reference lists exactly the accepted flow node types. The two gateway types and the
limiter leave room for the diamond and its side controls.

A card with **automatic height** grows when narrowed text wraps. A **stored height** fixes the
box. To fit a Value card to a single line, drag its top or bottom edge to the 38 px minimum.
Existing cards keep their saved height until resized.

`BoardCanvas` waits for the first measurement of the visible cards before saving initial positions.
Chain placement and arrows use fixed heights when present, measured natural heights when
available, and per-type estimates for unrendered cards.

For a **multi-card selection**, [`stretchSelection`](../../../src/plugins/hybridflow/selectionStretch.ts)
scales the distance of each card centre from the selection centre on each active axis.
The selection centre moves by half the change in the dragged edge, keeping the opposite
edge fixed. The calculation fits the outer edges of unequal cards before rounding positions.
Nearly aligned centres can land on the same pixel.

[`useSelectionStretch`](../../../src/plugins/hybridflow/useSelectionStretch.ts) measures the
pointer's travel at the zoom level where the gesture started. On a scrolled board, the
canvas keeps the visible area in place as the selection shrinks. Scrolling back releases
the extra space. Releasing the handle saves the changed positions in one layout request.
