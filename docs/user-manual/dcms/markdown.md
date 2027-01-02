---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Read and edit Markdown

[User manual](../README.md)

Open a `.md` or `.markdown` file to read its preview. Choose the **Visual editor** button (pen on
a page) to write directly in the formatted document. Changes save automatically.

1. **Format a paragraph.** Click in it and choose **Paragraph style** for a heading, or use
   the list or quote buttons.
2. **Format words.** Select the text and choose **Bold**, **Italic** or **Link**. For a link,
   enter a web address or a document path and choose **Apply**. Use **Undo** to reverse an edit.
3. **Return to the previous view.** Choose **Visual editor** again. The same draft appears in
   the panes you had open. Dashboard remembers the view for each file.

Use **Show Editor** to edit Markdown syntax or dictate in the source pane. **Show Preview**
brings the rendered document back. With both panes visible, use scroll synchronization to
follow the same section in each. [Preview zoom](../quick-guide/dashboard.md#adjust-the-zoom)
changes the reading size for this file and leaves the source editor at its own size.

**Preview** shows the final rendering of diagrams, formulas and plugin-specific content.
Use the source pane for these features or when exact Markdown punctuation matters. Visual
edits can change the Markdown spelling of a block, for example its list markers.

## Resize table columns

Tables **fill the available width** wherever Dashboard displays Markdown. Drag the **right edge**
of any column header except the last. The **last column** has no handle. When you widen a
column, the last one narrows by the same amount, and vice versa. The other columns keep
their widths. A single-column table has no handle.

Hover over a header to see its handle. In an HTML table with grouped headers, use the first
row with a separate cell for each column. With a handle focused, press **Left** or **Right**.
In a diagram, focus the element and press **Enter** to reach the first handle.

Double-click a handle or press **Enter** on it to **restore equal widths**. Widths apply only to
the current view. They leave the Markdown, copies and exports unchanged.

## Tooltips in the preview

Open **Show Editor** to add a tooltip. For a link, put a **quoted title** after the address.
CommonMark and GitHub Flavored Markdown support link titles. For plain text, use an HTML
`span` with a `title` attribute, or use `abbr` to give the full form of an abbreviation.

```markdown
[Help](https://example.com/help "Open the help page")

<span title="Available to everyone">Public</span>

<abbr title="Hypertext Markup Language">HTML</abbr>
```

In **Preview**, the browser uses these titles for its native hover tooltips. Keep essential
information visible in the document so readers using a keyboard or touch can read it.

## Table of contents

Open the headings menu in the tab strip to see the structure of the current document. Choosing a
heading takes you to it in the visual editor or in the open source and preview panes.

## Share a passage

Select words in the preview, right-click and choose **Copy link to this passage**. The link
opens the document, scrolls to those words and highlights them. **Copy internal markdown link**
copies a ready-to-paste Markdown link for your notes.

To write a section link, use the heading’s ID, for example `#document-metadata`. A link to
quoted words uses `#text=` and percent-encoded text. The copy command encodes the selection.

## Document metadata

The document panel bar has **Status** (`DRAFT`, `EXPERIMENTAL`, `APPROVED`) and **Role**
(`PRIMARY_SOURCE`, `DERIVED`) dropdowns. They read and update the document's YAML front matter.
Picking either role opens **Document provenance**, where the provenance description can be
edited for either role. Pick the current role again to reopen it. Changes autosave with the
source editor; closing the dialog keeps them.

**Skill definitions (`SKILL.md`) must not have a `document` key in their YAML front matter.**
It is rejected by skill validators. Leave both selectors empty for these files; if
present, remove it in the source pane while preserving the skill's
supported fields (such as `name`, `description` and `metadata`).

Files without metadata show empty selectors until a value is chosen. Metadata edits preserve
the Markdown body, other YAML fields and comments. Invalid YAML or a non-mapping header disables
the selectors with an explanation; fix it in the source pane to continue. Source edits and
changes on disk update the selectors too.

MADR decision records keep native fields such as `status` and `date` at the YAML root.
The panel selectors edit `document.status` and `document.role` independently and preserve
the decision metadata.

YAML front matter stays visible and editable in the source pane, and is hidden in rendered
previews, the visual editor and PDF/Word exports. Preview source positions still refer to the complete source file.

## Hybridflow illustrations

Paste a board from **Copy visible board as Markdown** or write a `hybridflow` JSON block.
See [Illustrate a Hybridflow board in Markdown](hybridflow-boards.md) for a working example
and instructions for publishing the SVG alongside the document.

## Exports

The Markdown toolbar's **Export** opens one dialog for both formats, with the **Theme** picked
there too. **PDF** prints a light rendering of the preview through the browser. **Word
(`.docx`)** downloads an editable document from the current source, including unsaved edits,
even with the preview hidden. Diagram SVGs and PNG compatibility previews are embedded alongside
native Word text, headings, lists, tables, links, code and images. Generation reports progress
and stops explicitly if a diagram or image cannot be included. A theme's palette paints the
native Word styles while its CSS and header stay PDF-only.

**Page breaks.** For PDF, the dialog adds **Prevent tables from breaking across pages**. Left
clear, the default, a long table continues on the next page and the section around it breaks with
the table. Ticked, each table stays whole with its heading, which can leave a shorter page above
it. The browser reads those rules from the print stylesheet; the operating system's print dialog
has no such setting.

See the [PDF export design, page breaks and themes](/exchange/dashboard/docs/plugins/markdown-edit/pdf-export.md)
and the [Word export design, themes and compatibility](/exchange/dashboard/docs/plugins/markdown-edit/word-export.md).

The dialog loads themes from `kiao-user-config/pdf-themes/` on each opening. Worker installs
and synchronizes the delivered neutral theme at startup. Custom themes can supply colors, CSS,
and an HTML header, without rebuilding Dashboard or changing the document preview.

See the [theme format and synchronization rules](/operation/worker/internal/files/configuration/pdfthemes/README.md).
Copy a delivered theme to a new filename before customizing it; delivered filenames are refreshed
at every worker start.

## Markdown skills for agents

- Document metadata and provenance. [markdown-metadata](../../../agentic-resources/skill-markdown-metadata/SKILL.md)
- Heading links and tables of contents. [markdown-anchors](../../../agentic-resources/skill-markdown-anchors/SKILL.md)
- Links to quoted passages. [markdown-passage-link](../../../agentic-resources/skill-markdown-passage-link/SKILL.md)
