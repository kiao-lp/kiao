---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Copy, cut, paste, clone, move and archive

[Board guide](README.md)

## Copy and paste a board

In the Boards list, open a board’s menu and choose **Copy board as JSON**. Right-click empty space
in the list and choose **Paste board** to paste at the top level, or use **Paste board** in the
destination folder’s menu. Paste opens the new board and chooses a free name. The JSON also works
with the Hybridflow MCP tools `board_copy` and `board_paste`.

The menu in the empty space also offers **Import board** for a board downloaded as JSON and
**Export tasks** for a CSV of archived flow nodes across boards.

A board copy preserves board and workflow values, descriptions, file references, empty workflows, archived cards, layout, limiter counts and saved outputs. Cards and workflows receive fresh IDs. Links between workflows and references to copied schema cards follow the new IDs. An active task becomes interrupted and its conversations stay with the source.

Use **Short description** in board settings or the workflow panel to describe the purpose in words an agent can match to a request.

## Copy and paste a workflow

Right-click a workflow rectangle and choose **Copy workflow as JSON**. On the destination
board, choose **Paste here** at the desired point. Press Ctrl+V (Cmd+V on macOS) to place
the copy below the existing cards, where it also goes if the chosen area is occupied.
Each paste creates a new workflow, including when the click is inside a workflow rectangle.

The JSON uses `kind: "kiao-workflow"` and `version: 1`. It holds the workflow name and optional
`values` under `workflow`, and every active member (including nodes hidden by a filter) in
`flowNodes`. Paste retains the shared workflow values, card sizes and relative
positions. The pasted workflow gets a new ID, and internal successor, route and schema
references use the new flow node IDs. A copied limiter keeps its **No passes left** branch only
when both successors are in the copied workflow.

Paste retains draft and blocked statuses. Other flow nodes start ready with fresh
limiter counters, empty execution histories and independent conversations. Agent and runner
selections carry over when the destination store holds the referenced IDs. Authored text
and asset links carry over verbatim.

## Copy, cut, paste and clone

Card menus offer **Copy … as JSON** and **Cut … as JSON**; the canvas menu pastes at its clicked
point. A gesture on a marked card targets the visible marked set. Any other card targets its own flow node.
Use [Move to…](#move-to-another-board) between boards in the same store to retain conversations.

Clipboard text uses the board's node shape in a versioned wrapper. One node uses the singular
form for compatibility; multiple nodes use the plural form:

```json
{ "kind": "kiao-flow-node", "version": 1, "flowNode": { "id": "task-1", "title": "Plan" } }
```

```json
{
  "kind": "kiao-flow-nodes",
  "version": 1,
  "flowNodes": [ { "id": "task-1", "title": "Plan" }, { "id": "task-2", "title": "Review" } ]
}
```

The reader also accepts bare node objects, bare node arrays and the old
`kiao-workflow-flow-node` wrapper. It rejects a bare board object with `flowNodes` rather than
mistaking the board header for one node.

| Data | Paste behavior |
| --- | --- |
| Node IDs | Always mint new IDs, including when pasting onto the source board |
| Successor links | Remap links whose endpoints are both copied; drop links to nodes outside the set |
| Mode and compaction | Retain even if the successor was dropped |
| Conversations | Remove the primary and secondary conversation links |
| Status | Copied tasks start as Draft. Cut flow nodes and copies of other types keep their status. |
| Description, multi-part template switch, tags, criteria and complexity | Retain |
| Agent and runner pin | Retain only if found in the destination store. Legacy harness IDs travel with the node. |
| Workflow membership | Pasted flow nodes join the workflow at the paste point, if any |
| Position | Clear; receiving layout places the nodes |

Agent and runner catalogues are read at paste time rather than using a possibly incomplete
screen cache. Clipboard failures or unreadable content produce a message. Multi-node copies
and pastes report counts; paste opens the first node. The Paste menu cannot promise a count
before the browser permits reading the clipboard.

Use **Instantiate here** to fill [clipboard templates](flow-node-templates.md) for the whole copy in one panel.

### Cut

Write the clipboard **before** removing nodes. A denied clipboard write leaves the board intact.
Cut removes the nodes as soon as the clipboard write succeeds. It can offer to archive or delete
linked conversations and script terminals.

### Move to another board

**Move to...** lists the other active boards in the same store by folder. For a workflow,
right-click its frame and choose the destination. The workflow moves with its active members and keeps
their settings, conversations, execution history and internal links. Archived nodes stay on the
original board, outside the moved workflow. Hybridflow places the group below the destination's cards and removes execution links
that would cross between boards. A limiter keeps its second branch when its first branch stays
connected. Finish or stop running members before moving the workflow.

For individual nodes, the command creates the destination nodes first and
removes the originals only after success. A failed creation leaves the source intact.

Moves keep primary and secondary conversation links and agent references, clear position, remap internal successor links and drop
links to nodes left behind. They do not ask about deleting chats that moved with the nodes.
See `flowNodeMove.ts`.

### Clone

Clone creates one node below the targeted node and opens it, independent of marks. Cloned tasks
start as Draft. Other flow node types keep their status. The clone retains content
and settings, with a new ID, no chat and no exported output. Outgoing links stay only when
targeting parallel or exclusive gateways, which allow another predecessor. It uses no clipboard.
See `boardOps.cloneFlowNode`.

## Archiving

From a card’s context menu, **Remove node…** applies to one card or the visible marked set.
**Archive** removes the nodes and their links from the active board. You can immediately
connect another node to a task whose predecessor you archived. The archived records remain
available for statistics and full board backups. If you archive a limiter’s **Passes left**
target, reconnect that branch before playing the limiter. **Delete** permanently removes
the nodes. **Cancel** leaves them on the board.

After Archive, Delete or Cut, Dashboard offers to remove linked conversations when neither
the board nor another active task on it uses them. Deleting
System Script nodes also offers to remove the terminals from their attempts on that board.
Choose **Archive** to keep the history, **Delete** to remove it or **Cancel** to keep the linked items as they are.
