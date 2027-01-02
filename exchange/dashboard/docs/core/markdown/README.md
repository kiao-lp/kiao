---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Markdown rendering solution design

Part of the [Dashboard solution design](../../README.md).

- [Image links](image-links.md) : resolve relative sources, load protected images and link pasted images.

## Mermaid label wrapping

Mermaid 12.4.0 measures HTML labels before it sizes the SVG. At fractional display
scales, Chromium can report **120.000015 px** for a 120 px box. An exact width
comparison then keeps the label on one line and the SVG clips its end.

The [Vite plugin](../../../vite-plugins/mermaid-label-wrapping.ts) treats differences
under **0.05 CSS pixels** as equal in Mermaid's `addHtmlSpan`. It applies the same
change during dependency optimization in development and in the production build.
The build fails if the plugin cannot find the comparison.

**When upgrading Mermaid**, check the upstream comparison. If Mermaid handles
rounding itself, remove the plugin and its [registration](../../../vite.config.ts).
Run the [Markdown preview test](../../../../../e2e/tests/dashboard/markdown-rendering.spec.ts)
in development and with `E2E_BUILT=1` after rebuilding Dashboard. It checks that the
rendered text fits inside each SVG label at 175% display scale.

## Table columns

[MarkdownTableResizers](../../../src/core/markdown/components/MarkdownTableResizers.tsx)
owns **column sizing** for the shared renderer, the visual editor and diagram descriptions.
Its [table styles](../../../src/core/markdown/components/MarkdownTableResizers.css) keep
the table at **100% of the available width** from the first render. Each column except the
last gets a right-edge handle and a temporary `<col>`. The browser gives the **last column**
the remaining width. A single-column table has no handles.

Dragging and the arrow keys use the same calculation. The renderer measures the cells at
the current zoom and limits the movement to the space the selected or last column can give
up. It uses **percentage widths** so the table follows its container. During a resize, only
the selected column and the last change width. Reset restores equal widths.

The visual editor places the controls outside the editable cell content. Diagram descriptions
keep the pop-up visible while the pointer or focus moves to a handle. Copies and document
exports use the table's authored layout.
