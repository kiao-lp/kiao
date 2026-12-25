---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Browser PDF export

The toolbar's **Export** dialog offers **Format** and **Theme**. `printMarkdownToPdf` clones
the mounted preview into a **light print document**, writes it into a blank window and calls
the browser's print dialog. No server renders the PDF and no PDF library runs: **the browser
paginates** the document from the print stylesheet alone.

| Source | Responsibility |
| --- | --- |
| `kit/MarkdownEditor/ExportModal` | Format, theme and page-break choices, one Export action |
| `core/markdown/printMarkdownToPdf` | Clone the preview, re-render diagrams light, emit the print document |
| `core/markdown/pdfThemes` | Palette variables, theme CSS and header HTML |
| worker `internal/files/configuration/pdfthemes` | Delivered and synchronized theme files |

The preview clone drops preview-only controls, width handles and toolbar buttons, then renders
Mermaid and PlantUML again for paper and moves ArchDia to its light palette. Themes are re-read
on each opening from `kiao-user-config/pdf-themes/`. A theme's palette paints the base rules,
its `css` appends and its `headerHtml` opens the page.

## Page breaks

Three rules decide where the paper cuts.

- **Heading sections.** `groupHeadingSections` wraps each heading and the blocks that follow it
  in a `.pdf-section`, which avoids a break when the block fits on one page.
- **Diagrams and code.** Images, SVGs, code blocks and quotations never straddle a page. Height
  caps keep a diagram inside the section that holds it.
- **Tables.** A table **follows the paper** by default and continues on the next page; the
  section carrying it breaks with it, so a heading never pushes a long table to a fresh page.

**Page breaks → Prevent tables from breaking across pages** switches back to holding each table
and its section whole on one page. A table taller than a page breaks anyway: the browser treats
an unachievable avoidance as a normal break. The choice reaches the print stylesheet as
`PrintPdfOptions.keepTablesOnOnePage`, set by the dialog and carried by `downloadPdf`.

The choice is PDF only. The [Word export](word-export.md) leaves page flow to the reader, whose
tables cross pages on their own.
