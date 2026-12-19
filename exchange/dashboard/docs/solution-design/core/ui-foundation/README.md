---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# UI foundation solution design

Part of the [Dashboard solution design](../../README.md).
The [code map](../../../../src/core/ui-foundation/README.md) describes the reusable component groups.

| Design | Covers |
| --- | --- |
| [Split panes](split.md) | Weighted divisions, resizing and controlled state |
| [Card and tabular lists](row-lists.md) | Full-width cards, row actions, table striping and column widths |
| [Reordering](reordering.md) | Pointer and keyboard ordering through row grips |

## Zoom controls

[`ZoomControl`](../../../../src/core/ui-foundation/zoom/ZoomControl.tsx) takes a **label**, a **factor**,
a change handler and optional presets. The host owns the factor and its persistence. Two controls
can share a tab strip. Their labels distinguish the targets in tooltips and accessible names.
The manual and Markdown previews share reading presets from 50% to 200%.
The [element magnifier](magnification.md) uses the subset from 100% to 200%.

The menu marks the current value, including an intermediate level set by dragging or scrolling.
Pointer capture keeps the drag on its button beyond the tab strip. After four pixels of movement,
each horizontal pixel adds or subtracts one percentage point from the starting zoom, bounded by
the presets. The yellow guide uses viewport coordinates in a portal outside the strip.
Releasing the pointer keeps the value and suppresses the associated click.

## Zoomable editing surfaces

`ZoomSurface` scales the content and its layout together so scroll bounds follow the zoom.
Its outer element forwards the editor's ref and interaction handlers. The host owns the scroll container.
By default, passing a change handler on the surface enables Ctrl/Cmd-wheel in ten-point steps.

- ArchDia and Graph use the SVG's intrinsic dimensions. Their file views have their own editor.
  This also covers ArchDia's Markdown editing dialog and the zoomable Graph embedded in Markdown,
  where the canvas is fitted to the column at 100%.
- Mindmaps size the surface from the notes and keep the document pane's scrolling and the map's
  keyboard shortcuts.
- The SVG editor uses the drawing's dimensions and places its text editor and context menu in
  the outer surface's coordinates.
- Hybridflow boards supply the logical size of the cards, workflows and links. The board's
  scroll container uses the surface's `navigation` option with the tab strip's zoom levels.
  Ctrl-wheel steps through those levels around the pointer. Ctrl-drag pans the board within
  its scroll bounds.

## Decision records

- [Magnification in place](magnification.md).
- [KIAO interface design](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-ui-design/SKILL.md).

The [shared decision index](/docs/architecture/decisions/README.md) tracks IDs and supersession.
