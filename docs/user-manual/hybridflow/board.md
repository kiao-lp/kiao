---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# The board

[Board guide](README.md)

A **flow node** is an element of the board, such as a task or a gateway. Its **card** is
what you select and move on the canvas. Archiving a flow node hides its card and keeps
the node in the board. [Archiving](clipboard-and-archive.md#archiving)

Arrows show successor links. The `onSuccess` setting defines execution order independently
of card positions.

Open **Board settings** beside **Back to boards**. The panel opens on the right.
Use **Spec** for the name, description, folder, files and shared values.
The tab bar holds the board status and **Link style**. [Context groups](workflows.md)

Under **Options → Cards and links**, three checkboxes start checked and save
independently for each board.

- **Show statuses** displays status indicators on task cards.
- **Show agents** displays the agent name on AI task cards.
- **Show output schema links** displays the dotted lines and their junction dots.
  Hiding them leaves the arrows, schema cards and type warnings visible.

In **Options**, choose the default agent, model or Pi profile, reasoning effort and permission
mode. Each new AI task gets a copy of these [settings](settings.md). You can change them on
the task. Changing the board defaults leaves existing tasks and conversations as they are.

Use **New board conversation** in the board’s tab bar to start with these defaults. If the board
has no agent, the picker opens. The adjacent bubble opens the board’s only conversation.
With several conversations, overlapping bubbles open a menu with the primary one first.
Manage the links in **Board settings → Options**. [Conversations](conversations.md)

## Work with an agent while editing the board

Choose **Start interactive mode** in the Board tab bar. In **Instructions pour l'agent**,
tell the agent what to do. For example, ask it to flag missing acceptance criteria when
you finish editing a task. Instructions are required each time you start.

The board's **primary conversation** keeps its agent and settings. If there is no primary
conversation, check the agent, model or Pi profile, effort and permission mode in the
dialog. The board defaults fill in these choices. Complete any missing ones and choose
**Start**. Dashboard creates the conversation and makes it primary.

The first message includes your instructions, a reference to the Hybridflow tools and
the full board as JSON. Dashboard then groups saved changes after one second of inactivity.
If a message would exceed 1 MiB, Dashboard attaches its JSON as a file.

- Deselect a card to send its creation or the fields you changed, including position and size.
- Adding a successor sends the source and target of the new link.
- Deleting or archiving a node sends its ID once the change succeeds.

Only edits from this tab trigger messages. If the agent is busy or waiting for a form,
messages wait their turn. **Stop interactive mode** discards unsent changes and leaves
the current turn running. Closing the board, changing the primary conversation or losing
the connection also ends interactive mode. Start again to send a fresh snapshot.

## Rearrange selected cards

Select two or more visible cards. Drag the **left or right handle** inward to bring columns
closer together, or the **top or bottom handle** to bring rows closer together. Drag outward
to spread the cards apart. A **corner handle** adjusts both axes at once.

The opposite side or corner stays fixed. Cards keep their size and order, even when some
are nearly aligned. Hatched rectangles mark overlaps. Press **Escape** to cancel the preview
or release the handle to save the positions together.

The context menu offers **Arrange in a serpentine layout** when at least two selected cards form **one directed path**.
Only successor links between selected cards count. With the canvas focused, **Ctrl+1** also runs the command.
The first card goes at the top right and each row reverses direction. The grid starts at the selection’s
upper left and moves down just far enough to clear other cards.

## Where a card sits, and who decides

Each node stores `"spot": { "x": 320, "y": 160 }` in the board record. Positions travel with
board data across clients; they are not browser preferences.

Dragging the edge of a selected card saves its dimensions as `"size": { "w": 260, "h": 140 }` on the flow node.
The width is always part of a stored size; an absent height keeps the card's natural height, so
wrapped text still grows the card. Sizes travel with the board like spots.

An absent spot means unplaced. On first display, one write assigns spots:

- Initial layout follows chains left to right. Each step starts beyond the preceding card's right edge. The next row starts below the tallest card in the row.
- New unplaced nodes start below the positioned cards. Dashboard uses their saved dimensions and measures visible cards with natural height.
- Later renders keep saved positions; only explicit moves rearrange them.

The runner preserves spots when updating execution state. Pasting at a point lays out the copied chains from that point using their card sizes. Clones keep an offset position near their source.

## The gestures

| Gesture | Result |
| --- | --- |
| Click | Open the panel |
| Right-click a card | Flow node actions |
| Right-click empty canvas | Create a flow node, paste a copy, or fill copied templates and instantiate at that point |
| Ctrl + mouse wheel | Step through the zoom selector's levels. The point under the pointer stays in place until scrolling reaches a board edge. |
| Ctrl + left drag anywhere on the board | Pan the board |
| Drag empty canvas | Mark the cards the selection box overlaps. Hold Shift or Cmd to add them to the current selection. |
| Drag a card | Move it, along with the visible marked cards if it is marked |
| Drag a selected card's edge | Change its width from a side, its height from the top or bottom |
| Touch drag | Scroll the canvas |
| Drag a chain knob | Set a successor. On a parallel gateway, exclusive gateway or limiter, add a branch. |

**Hover over any card** to reveal its chain knob and action button (**Play**, **Stop** or
**Work on this task**), when available. You can also press **Tab** to focus the card and reveal
these controls. On devices without hover, they stay visible.

On an event, the **action button** straddles the circle on the left
and the **chain knob** straddles it on the right, when available.

During a move, cards follow the pointer and arrows update once per frame. New nodes
are unnamed and open in their editor.
See [node types](flow-node-types.md) and [multi-card gestures](editing-cards.md#several-cards-at-once).

Resize edges are shown on the selected card. The card grows or shrinks from the edge being
dragged and does not move as a whole; a left or top edge keeps the opposite edge where it was.
Each card's minimum width and height leave room for its shape and controls.

## The arrows

All arrows share a relation layer above workflow backgrounds and below cards, including
links across workflows. Strokes receive hover events; empty space passes events through.
Link dragging resolves targets through any strokes it crosses.

Each board saves its own link style. **A · Adaptive curves** uses smooth curves and
keeps nearly aligned cards on a straight vertical or horizontal link when there is room.
**B · Rounded lanes** uses horizontal and vertical segments with rounded corners.
Both choose connection points on the shapes, order branches at each side and look for a
clear path around intervening cards. The **Straight lines** option connects the outlines along
the line between their centers. A is the default for new and existing boards.

A solid line means `continue` with a forked chat; a dashed line means no chat handoff.
Links to filtered or archived endpoints are not drawn. See [handoff rules](on-success.md).

With **Show output schema links** on, a **fine dotted line** connects a JSON Schema
card to each arrow carrying an output of that type. The **dot on the arrow** marks
the connection. Several nodes can share the same schema. Hover over a dotted line
or focus it with Tab to identify the schema, the source node and its successor.

The line follows the board’s link style. It appears when the node, its successor and its
**Output type** card are visible on the same board. A schema from another board still
defines the output. See [structured data](playing-flow-nodes.md).
