---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Dashboard — board UI solution design

Part of the [Dashboard solution design](../../README.md). Cross-container boundaries are in the
[hybridflow interaction design](/docs/solution-design/partitions/hybridflow/interactions.md);
card behavior and code locations are in the [board guide](README.md).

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
as the flow node editor. New and existing boards default to Ready. Changing the status requires an
explicit edit to the board. The adjacent link-style menu shows the current route as a single icon. Its choices pair a route glyph with its full name and patch the same board. The canvas
reads `linkStyle` from its summary and redraws each visible successor as an SVG path. Both routed
styles rank ports by direction and branch order. They score paths for card intersections before
length and turns. A local orthogonal search can supply a rounded detour around obstacles.
Symbol outlines, controls and captions are measured in canvas coordinates.

An exclusive gateway or limiter can name each outgoing arrow in `branchLabels`, keyed by
successor ID. The canvas supplies `>0` and `0` for unlabelled limiter exits in branch order.
`linkRouting/labels.ts` uses the measured SVG text and the direction of the path across the word.
It checks both sides near the source for space clear of cards, workflow headings, other labels
and strokes. The same placement runs after a move, resize or link style change.

**Board settings** and **Workflow** share `ContextGroupPanel` for the name editor, description,
folder, source files and values. Each caller supplies its name editor and registers its title and
actions with `CentralPanelControls`. The tab strip reserves room for its overflow button alongside
the context actions and the layout switches.

With conversations enabled, **Board settings** puts the context group in **Spec**.
**Options** shares `AISettingsEditor` and `LinkedConversations` with the task panel.
`BoardConversationControls` in the board tab bar uses the same menu as task cards when
several conversations are linked. Its start button uses the board's `aiDefaults` and opens
the picker when the agent or harness is missing. The canvas copies these defaults when
creating an AI task. [Conversation filtering](conversations.md)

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
independent. Each edited field keeps its local value until the watch reaches the revision
returned by its latest PATCH. The editor keeps the spelling the user typed when the store
only normalized it, such as trimming a workflow name. A later change to the same field
from another writer appears in the editor. The browser mints IDs when creating or pasting
individual flow nodes.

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

## Connection limits and interchange

| Node kind | Predecessors | Successors |
| --- | --- | --- |
| Task or Scheduler | At most one | At most one |
| Shutdown | At most one | None |
| Parallel gateway | Several | Several |
| Exclusive gateway | Several | Several |
| Limiter | At most one | At most two, in branch order |
| Note or Value | None | None |

Dragging, selectors and cloning can add an incoming link to either gateway type.
Before Play, UI and runner
validate the live connected component and name an invalid node; independent chains remain
playable. The runner also validates restarts and resumes. Archived links reserve predecessor
slots while remaining excluded from execution.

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

Workflow rectangles derive bounds from member positions (`workflowBounds.ts`), with padding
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

A selected card draws four edge handles. Dragging one resizes the card through the same
field-level write as any other edit: the width from a side, the height from the top or bottom.
A left or top edge moves the spot so the opposite edge stays fixed. `cardSizeOf` clamps a stored
size to the type's minimum. The two gateway types and the limiter share a diamond shape, with
minima that leave room for the shape and side controls. A stored height fixes the box. A card with
automatic height grows when narrowed text wraps. `BoardCanvas` waits for the first measurement of the visible cards before saving initial positions. Chain placement and arrows use fixed heights when present, measured natural heights when available, and per-type estimates for unrendered cards.

## Board placement

The **Board** toolbar tab mounts beside the **Document** tab. `/hybridflow/boards/<slug>` selects a board and `/hybridflow/boards` selects the list. `AppRouteDeclaration.panel` selects the tab on navigation while leaving other areas mounted. Board templates use the Board stack. Search results and Git diffs use the document stack.
