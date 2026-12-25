---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Markdown plugin solution design

Part of the [Dashboard solution design](../../README.md).

| Design | Covers |
| --- | --- |
| [Static versions](static-versions.md) | Browser generation, output naming, diagram assets and failure reporting |
| [Browser PDF export](pdf-export.md) | Print document, page breaks and the table page-break choice |
| [Browser Word export](word-export.md) | Native OOXML, diagrams as pictures and the exported palette |

The plugin claims `.md` and `.markdown` files and contributes Markdown creation, static versions
and diagram rendering actions. The shared editor kit owns visual editing, source and preview.

- [Markdown user guide](/docs/user-manual/dcms/markdown.md)
- [Markdown editor solution design](../../kit/MarkdownEditor/README.md)
