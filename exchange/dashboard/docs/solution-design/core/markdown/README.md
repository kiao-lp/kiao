---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Markdown rendering solution design

Part of the [Dashboard solution design](../../README.md).

| Design | Covers |
| --- | --- |
| [Image links](image-links.md) | Document-relative sources, authenticated resources and pasted-image links |

## Table columns

[MarkdownTableResizers](../../../../src/core/markdown/components/MarkdownTableResizers.tsx)
owns **column sizing** for the shared renderer, the visual editor and diagram descriptions.
Its [table styles](../../../../src/core/markdown/components/MarkdownTableResizers.css) keep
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
