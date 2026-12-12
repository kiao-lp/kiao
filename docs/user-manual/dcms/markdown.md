---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Read and edit Markdown

[User manual](../README.md)

Open a `.md` file to read its preview. Use **Show Editor** to edit the source and **Show Preview**
to bring the rendered document back. With both panes visible, use scroll synchronization to
follow the same section in each. The preview zoom changes the reading size.

## Table of contents

Open the headings menu in the tab strip to see the structure of the current document. Choosing a
heading brings it to the top of the preview and puts the caret on its line in the source.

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
previews and PDF/Word exports. Preview source positions still refer to the complete source file.

## Exports

The shared Markdown toolbar prints PDF through the browser dialog and downloads an editable
Word document (`.docx`) from the current source, including unsaved edits, even with the preview
hidden. Diagram SVGs and PNG compatibility previews are embedded alongside native Word text,
headings, lists, tables, links, code and images. Generation reports progress and stops explicitly
if a diagram or image cannot be included. Word downloads neutrally at once; an arrow
beside the button offers the same store themes as the PDF menu, whose palette paints the
native Word styles while their CSS and header stay PDF-only.

See the [Word export design, themes and compatibility](/exchange/dashboard/docs/solution-design/plugins/markdown-edit/word-export.md).

The PDF menu loads themes from `kiao-user-config/pdf-themes/` on each opening. Worker installs
and synchronizes the delivered neutral theme at startup. Custom themes can supply colors, CSS,
and an HTML header, without rebuilding Dashboard or changing the document preview.

See the [theme format and synchronization rules](/operation/worker/internal/files/configuration/pdfthemes/README.md).
Copy a delivered theme to a new filename before customizing it; delivered filenames are refreshed
at every worker start.

## Markdown skills for agents

- Document metadata and provenance. [markdown-metadata](https://github.com/kiao-lp/skill-markdown-metadata/blob/ad22d19d2060b1d0a0f818fee02dacc3e447e234/SKILL.md)
- Heading links and tables of contents. [markdown-anchors](https://github.com/kiao-lp/skill-markdown-anchors/blob/c397eaf94a61946503d6738c0209621ca2ff96ab/SKILL.md)
- Links to quoted passages. [markdown-passage-link](https://github.com/kiao-lp/skill-markdown-passage-link/blob/f8ec01d91c9ce38c3029cc892ad185e6c63c1d54/SKILL.md)
