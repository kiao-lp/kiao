---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Markdown editor solution design

Part of the [Dashboard solution design](../../README.md).

## Embed the editor

Import from `@kiao-dashboard-kit/markdown-editor`. The host owns **one Markdown string**,
its loading and its save policy. Use `useMarkdownEditorControls` for a file or
`useLocalMarkdownEditorControls` for a panel or dialog. Spread `toolbarProps` on
`MarkdownEditorToolbar` and `bodyProps` on `MarkdownEditorBody`, passing `editorRef` as
its ref and the draft as `value` and `onChange`. For **read-only** content, pass `readOnly`
to the toolbar and omit `onChange` from the body.

**Visual editing** temporarily hides both panes. Its flag is independent of the source
editor, pane visibility, zoom and scroll synchronization. Switching views does not write
the document. See the [user guide](/docs/user-manual/dcms/markdown.md).

## Replace the visual editor

The [visual adapter](../../../../src/kit/MarkdownEditor/visual/VisualEditor.tsx) and its
formatting bar load together on demand. Only this directory imports Milkdown Kit. Keep
the boundary in **Markdown**, with an image URL resolver and a ref for block insertion,
heading navigation and printable content. The host never stores an editor-specific model.

The adapter keeps YAML outside the editable body, enables source preservation for unchanged
blocks and reports edits synchronously so switching panes or saving sees the latest text.
External changes update the document without triggering a write. Check these behaviors in
[the browser tests](/e2e/tests/dashboard/markdown-visual.spec.ts).

## Related designs

| Design | Covers |
| --- | --- |
| [Preview size](preview-size.md) | Per-file zoom, reflow, scroll anchoring and magnifier coordinates |
| [Table of contents](table-of-contents.md) | Heading menu, source lines and navigation into both panes |
