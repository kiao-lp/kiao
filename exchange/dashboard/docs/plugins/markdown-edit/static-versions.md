---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Static versions (`plugins/markdown-edit/StaticVersionPlugin.tsx`)

Part of the [Dashboard solution design](../../README.md).

**Generate static version** converts `name.src.md` into `name.md` plus `name.assets/`.
`markdown-edit` opens the source as ordinary Markdown. The generated copy replaces diagrams
with image links such as `![Diagram](name.assets/01-mermaid.svg)`, so standard Markdown viewers
can display them.

The naming convention is the contract; there is no manifest. Generation reads the source and
overwrites the output Markdown and asset directory. A source and its output can be moved or
renamed using ordinary file operations.

Preserve diagrams quoted inside longer example fences. Derive image dimensions
from the SVG viewBox so a percentage width does not determine the exported size.

If a diagram fails to render, retain its fenced source and report it. Never replace document
content with a blank or baked error image.

**Render diagrams** updates a Markdown file in place. It preserves the source fence inside a
`kiao:diagram` comment and adds a relative image link. Dashboard renders the source and hides
the companion image. Other viewers display the image. After a source edit, run the command
again to refresh the SVG. A failed update leaves the previous block and its image in place.

Both commands use the current theme and preview renderers in the browser. A
[Hybridflow illustration](../../kit/board-drawing.md) produces a standalone SVG with local
arrowheads, text and vector shapes. No board service or execution client is involved.
