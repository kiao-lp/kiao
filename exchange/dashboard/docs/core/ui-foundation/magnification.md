---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Magnification in place

`core/ui-foundation/zoom/` supplies one app-wide magnifier. Ctrl-click, Cmd-click or a 500 ms
touch hold magnifies the nearest matching element to **125%**. `SelectedElementZoom` connects
the [zoom control](README.md#zoom-controls) in the first central tab strip to this selection.
Escape or repeating the gesture restores it. At 100%, it returns to the flow while remaining selected.
Fenced Markdown blocks participate. Other elements opt in
through `zoomable`.

Chat prose runs between tool calls are separate targets, and an inner diagram magnifies
alone. CSS `zoom` redraws content at the larger size. The target uses `position: fixed`,
and a placeholder keeps its space in the original layout. Transformed or filtered ancestors
can contain the fixed target and let an intervening scroll container clip it, even when an
animation leaves an identity transform behind. The control strip stays outside the magnified
area so the magnifying glass remains accessible. Oversized content scrolls internally.
