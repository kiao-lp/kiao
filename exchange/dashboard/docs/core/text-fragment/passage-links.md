---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Linking to a passage

Part of the [Dashboard solution design](../../README.md).

Passage links quote rendered words and open the Markdown preview with that passage highlighted
about one-third down the pane. Use **`#text=`**. The
[authoring skill](/agentic-resources/skill-markdown-passage-link/SKILL.md) owns syntax and encoding
examples; this page describes the implementation in `src/core/text-fragment/`.

## Grammar and resolution

A directive has `prefix-,start,end,-suffix`, with only `start` required. Start alone quotes a
passage; start/end delimit a longer or cross-block passage. Prefix and suffix disambiguate
repeated text. Terms match case-insensitively with collapsed whitespace and word boundaries;
one term cannot span blocks. Multiple directives are fallbacks, using the first that matches.

Dashboard uses text-directive terms with its own delimiter. Browsers strip native `:~:` from URLs before page code reads them, including router history updates. The parser accepts `:~:` in document and pasted strings; writers emit `#text=`. Client-rendered Markdown and router navigation require application-controlled matching and placement.

## Highlighting

Keep the passage in place while images and diagrams load. Stop repositioning it as soon
as the reader interacts with the document. Use the shortest link that distinguishes a
selection, adding context one word at a time when needed.

Highlights do not insert `<mark>` elements into React-owned output. Source/preview scroll
synchronization remains active, bringing both panes to the passage.

## Copy and scope

The preview checks for a passage in its current selection before opening the shared
[context menu](../../../src/core/ui-foundation/interactions/ContextMenu.tsx) at the pointer. The browser
offers its menu when the preview finds no passage. Plain Copy remains beside Copy link.

Copied passage links are absolute Dashboard URLs for sharing. Pasting one into Markdown
uses `normalizeDocumentLink` to produce a DCMS link with the same fragment. Only the open Markdown file enables `passageLinks`
on `MarkdownEditorBody`. Embedded previews such as task descriptions have no document URL that
identifies their text and must not offer passage links. See [internal links](../navigation/internal-links.md).
