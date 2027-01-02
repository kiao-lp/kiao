---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Editing flow nodes

[Board guide](README.md)

## Editing

Click a card to open its flow node in the **Flow node** panel. `FlowNodeEditing-ctx` writes
individual fields and `FlowNodeControls` provides the controls, arranged vertically in the panel.
Editing requires no Apply step.

The board tracks openings with `openingId`, so reopening the same node still updates the
panel. A click selects the card and reveals the panel.

### Creating and typing

Canvas creation uses the selected kind, opens an unnamed node and requests title focus through
`titleCaret`. The panel honors that request only for its own node; unrelated openings do not
steal focus. For an AI task, open **Options → Agent** to choose the agent, model and
reasoning effort together. Set the [task folder and permissions](settings.md) before playing it.

New tasks can start with a Markdown footer. [Set the task description footer](../quick-guide/configuration.md#global-kiao-settings)

Open **Audit log** in the **Flow node** panel to see the node's status changes, newest
first. Dashboard shows the times in your browser's local time zone. Every node has this tab.

Tasks also have **Spec**, **Options** and **Result**. The status menu,
[Multi-part template](flow-node-templates.md) switch and **Archive node** are available on every
tab. Spec shows the title, folder, description, output schema and success criteria.
For a Human or Hybrid task, enter an optional name or role in **Assignee** below the title. Press Enter or
leave the field to save it. The name or role appears on the card. Clear the field to remove it.
Type the description or dictate it with the microphone beside the output type. To format it,
choose **Open task description**, then **Visual editor**. Read-only tasks show the preview.
For AI tasks, Runner sits to the left of Folder in the same row, using 34% of the
available width while Folder uses 66%. Options shows agent settings, the
[conversation link](status-and-chat.md), task chaining, complexity and tags, in that order.
Result shows the stored task result and, for AI tasks, the cost and token totals, with cache
and reasoning details in a tooltip. Opening
another node returns to Spec; switching tabs keeps the description editor mounted.
Task input editing follows the [status rules](status-and-chat.md).

A [Script](flow-node-types.md#script) uses the same tabs. **Spec** contains the interpreter,
execution profile, folder, timeout and code. **Options** groups the successor, exit codes,
environment variables and tags. **Result** gives access to the exit code and terminal history.

Script and AI cards have a [**Tests** tab](card-tests.md) between **Options** and
**Result** for named examples and their latest verdicts.

A **Value** card opens a form when its type names a schema on this board. Use the field
labels to enter answers and the add or remove buttons to edit lists. The **JSON** button
opens the same value in CodeMirror. Return with **Form**. An unfinished JSON entry stays
in the source editor until you finish it.

Choose **No type** to edit free JSON or **JSON Schema** to define a type for other cards.
The **JSON Schema** tab defines the fields and validates answers. Give fields and choices
titles to use as labels. Add a description when the person answering needs instructions.

Open **UI Schema** on the same card to customize its forms. For a schema with fields
named `decision` and `comment`, this presentation puts the decision first and gives the
comment a multiline input.

```json
{
  "ui:order": ["decision", "comment", "*"],
  "comment": { "ui:title": "Reason for the decision", "ui:widget": "textarea" }
}
```

Changes save automatically. Every value using this schema inherits the presentation.
The **Result** tab uses its labels and field order when displaying saved answers.
Clear the **UI Schema** editor to use the default form again.

A **Note** displays Markdown on the canvas. Choose **Visual editor** in its panel to format
the note directly. [Read and edit Markdown](../dcms/markdown.md)

### Files and images

Dropping a document into the task description inserts a Markdown link with a DCMS link as
its destination. Pasting an image saves it to the chosen folder (the board's folder by
default) and inserts an image on its own line with a DCMS link as the source. The preview and
runner resolve the image, and the turn receives its absolute path on the worker.
[Playing flow nodes](playing-flow-nodes.md)

### Panel lifetime

Selecting a card opens its flow node in the **Flow node** panel; the panel's draft outlives a hidden toolbar tab.

Leaving the board drops its in-memory content; returning reads it afresh. Dragging uses the
mouse; touch movement scrolls the canvas.

### Removal

Open **Remove node…** from the card's context menu or press **Delete** on a focused card.
Choose **Cancel**, **Delete** or **Archive** in the dialog.
After the board change succeeds, the Dashboard can offer the same choice for linked conversations
and for the terminals of deleted System Script nodes. See [clipboard and archive](clipboard-and-archive.md).

### Several cards at once

Ctrl-click (Cmd-click on macOS) toggles a mark. Escape clears marks; a plain click starts again
with one card. Marking does not open another editor or discard its draft.

**A gesture on a marked card targets the visible marked set. An unmarked card targets its own
flow node.** This applies to drag, Remove, Copy, Cut and Move. Menus state
the affected count. Clone always targets one node.

Filtered-out nodes stay outside these selections. **Remove** confirms the names of the targeted nodes together.

`boardDom` resolves card positions from the DOM at pointer time. A ref registry would retain
stale geometry because antd Dropdown composes refs only at mount, causing moved cards to
receive chain links at their old positions.

## What a card shows

| Type | Canvas display |
| --- | --- |
| AI | Title, tags, status, agent and Play when eligible; missing required settings show a warning |
| Human | Title, tags and status, with a person marker |
| Kiao Ready | Filled lightning bolt when enabled, crossed-out bolt in a dashed circle when disabled |
| End | BPMN end event with a thick circular outline and an empty center |
| Shutdown | Thick event circle with power symbol, no outgoing knob |
| Scheduler | Clock event, wait label and direct Play/Stop when eligible; title stays editable in the panel |
| Harness usage | Gauge with the harness, limit and threshold on the canvas and direct Play/Stop when eligible |
| Parallel gateway | Plus diamond and branch count |
| Exclusive gateway | Cross diamond and ordered routes in the panel |
| Note | Rendered Markdown |
| Value | Title with database symbol |

Tasks keep descriptions in their editors. Settled AI cards show the agent name (or legacy
model), leaving folder, effort and permission in the settings editor. Hover or focus the
**Incomplete** warning on a card to see which settings or successors need attention.

Status colors appear as a fixed-width left stripe on rectangular task cards or as the symbol's
ring. Error and active execution use a full outline. A played task's speech bubble opens its
conversation. See [status and chat](status-and-chat.md).
