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

Open **Board settings** to the right of **Back to boards** to edit the name, short description,
folder, files and shared values. Use **Link style** beside the board status in the tab bar.
The panel opens in the right bar by default. [Context groups](workflows.md)

## Rearrange selected cards

Select two or more visible cards. Drag a side of the selection rectangle to stretch the spacing on one axis, or a corner to stretch both axes. The opposite side or corner stays fixed. Cards keep their dimensions, and hatched rectangles mark overlaps. Escape cancels the preview. Releasing the handle saves the positions together.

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

On gateways and events, **hover over the card or a control's position** to reveal the chain knob and
any action buttons. Tab to the card to reveal its controls with the keyboard. On devices without
hover, the controls stay visible. On an event, the **action button** straddles the circle on the left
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
