---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Dashboard — board UI solution design

Part of the [Dashboard solution design](../../README.md). Cross-container boundaries are in the
[hybridflow interaction design](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md);
card behavior and code locations are in the [board guide](../../../../src/plugins/hybridflow/README.md).

## Routes and panel lifetime

`/boards/<handle>` opens a board in the movable **Board** panel; `/boards` opens its list.
The **Boards** tab lists boards beside the document. Board routes keep Document mounted,
and document navigation retains the board, selection and controls in app-lifetime providers.
The rename dialog edits the title and the public ID used in the URL. It previews an ID generated
from the title by default. Uncheck generation to edit the ID or keep the current one. On an open
board, changing the ID updates the browser URL in place and keeps the canvas and selection.
Reads and queued edits use the internal board ID once the board is loaded.

Both lists show expandable folders with indented board rows and the status icon after each board name.
The **Board settings** tab strip lets the user set the board status using the same choices and colors
as the flow node editor. New and existing boards default to Ready. Changing the status requires an
explicit edit to the board. The adjacent link-style menu shows the current route as a single icon. Its choices pair a route glyph with its full name and patch the same board. The canvas
reads `linkStyle` from its summary and redraws each visible successor as an SVG path. Both routed
styles rank ports by direction and branch order. They score paths for card intersections before
length and turns. A local orthogonal search can supply a rounded detour around obstacles.
Symbol outlines, controls and captions are measured in canvas coordinates.

Right-click a board to download, rename, move or delete it. In the **Board settings** panel, the pencil beside the board name edits its name and public ID in place. Right-click a folder to create a board in it,
rename it or delete it.
Shift+F10 opens the menu on a focused row, and a long press opens it on touch screens. Folder
expansion is saved in Dashboard's server-side view state by screen size, as in File tree.
[Folder storage](/operation/hybridflow-store/docs/solution-design/schema.md)

A click to edit an AI or Human task sets `/tasks/<task-id>?board=<board-id>` in the address bar.
Opening that URL selects the board and reveals the **Flow node** editor. The `board` parameter accepts
the internal ID or the public ID. Without it, Dashboard resolves the board from the task ID. Task navigation
on the open board reuses its canvas and change subscription. Browser Back and Forward restore the
task selection. If the Board and Flow node tabs share an area, Dashboard moves Flow node to a side area so
both are visible.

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

Description edits appear immediately in the editor. A pause of one second groups successive
keystrokes into a single PATCH. Pending edits retain their board and task IDs. The write queue
flushes the description before another board write or before playing a task.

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

Archiving updates a node's boolean flag; it creates no Markdown archive file.

Workflow rectangles derive bounds from member positions (`workflowBounds.ts`), with padding
and label space. Dragging a rectangle moves its members through the same spot operation as
node dragging. Clicking its background opens the Workflow panel. Empty or entirely hidden
membership draws nothing; removing the final member removes the empty workflow.

Dashboard serializes the loaded workflow and its members when copying to the clipboard.
Agents get the same format from hybridflow-store. Both paste through the store, which
remaps references and commits the new group and members together. Dashboard refreshes the
board after that write.

A selected card draws four edge handles. Dragging one resizes the card through the same
field-level write as any other edit: the width from a side, the height from the top or bottom.
A left or top edge moves the spot so the opposite edge stays fixed. `cardSizeOf` clamps a stored
size to the type's minimum. The two gateway types and the limiter share a diamond shape, with
minima that leave room for the shape and side controls. A stored height fixes the box. A card with
automatic height grows when narrowed text wraps. Arrows use the measured height of the card.

## Board placement

The **Board** toolbar tab mounts beside the **Document** tab. `/boards/<handle>` selects a board and `/boards` selects the list. `AppRouteDeclaration.panel` selects the tab on navigation while leaving other areas mounted. Board templates use the Board stack. Search results and Git diffs use the document stack.
