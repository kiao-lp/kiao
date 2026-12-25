---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# A divided centre (`src/core/ui-foundation/layout/`)

Part of the [Dashboard solution design](../../README.md).

`SplitRow` arranges parts horizontally with draggable separators. It hosts the Dashboard columns, Markdown source
and preview, and the document beside a [secondary document](../../README.md#secondary-document-srccoredashboard-uidocumentssecondary).
Rows may nest.

Parts store relative weights (`flex-grow`), so proportions survive viewport and side-column
changes. Dragging changes only the two adjacent weights and enforces `MIN_PART_SIZE`, leaving
each part reachable. [splitModel.ts](../../../src/core/ui-foundation/layout/splitModel.ts) owns the arithmetic.

During a drag, [SplitRow](../../../src/core/ui-foundation/layout/SplitRow.tsx) previews widths
in a **local React transition** so tab measurements and popup updates can finish between moves.
On release, cancellation or loss of pointer capture, the row commits the **two final weights**
once. If a layout switch removes the divider mid-drag, the row discards the preview.

The reusable row accepts local or controlled weights. Dashboard's
[adapter](../../../src/core/dashboard-ui/preferences/PersistentSplitRow.tsx) makes weights global per row
through `useGlobalViewState('split:<row id>')`. The outer Dashboard row keeps its three
column weights in `global.toolBars.weights`. Each part retains the caller's class, style, ref, scroll
handler and data attributes. A `collapsed` part stays mounted but uses no width or handle,
as when both Markdown panes are hidden.
