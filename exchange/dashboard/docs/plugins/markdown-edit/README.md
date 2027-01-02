---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Markdown plugin solution design

Part of the [Dashboard solution design](../../README.md).

The plugin claims `.md` and `.markdown` files and contributes Markdown creation, static versions
and diagram rendering actions. The shared editor kit owns visual editing, source and preview.

- [Markdown user guide](/docs/user-manual/dcms/markdown.md) : read, edit and share Markdown.
- [Markdown editor](../../kit/MarkdownEditor/README.md) : embed the editor and manage editing modes.
- [Static versions](static-versions.md) : generate files in the browser and handle diagram assets and failures.
- [Browser PDF export](pdf-export.md) : prepare the print document and control page breaks.
- [Browser Word export](word-export.md) : generate OOXML, export diagrams as pictures and apply the palette.
