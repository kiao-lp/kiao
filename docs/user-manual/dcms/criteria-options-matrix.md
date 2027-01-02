---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Criteria × Options Matrix

Open a `.cropt.json` file with the **Criteria × Options Matrix** plugin enabled.
Criteria appear in rows and options in columns. Hover over an assessment symbol
or focus it with the keyboard to see its level and the author's comment. Select
the symbol to keep a long comment open while you read it.

Use the **Requirement** column to adjust the comparison. The matrix puts the
most demanding requirements at the top and the highest-scoring options first.
Select **Export SVG** in the document tab bar to download the current comparison.

## Scoring

For each criterion, multiply the requirement weight by the assessment score.
The option's total is the sum of those results. A red tint highlights points
lost when an option falls short of meeting the criterion out of the box. An
unassessed criterion contributes zero.

| Requirement | Weight | Assessment level | Score |
| --- | ---: | --- | ---: |
| Must | 8 | Out of the Box | 3 |
| Should | 4 | Configuration | 2 |
| Could | 2 | Customization | 1 |
| Won't | 0 | Not Supported | 0 |

## Set the initial requirement levels

Changes made in the table are temporary. Open **JSON source** to edit the
`criteria` and `options` arrays. Each option's `assessments` map uses criterion
IDs as keys. Its values are assessment levels or objects with a `level` and a
Markdown `comment`.

The optional `requirements` profile sets the initial requirement levels.
The keys in `levels` are criterion IDs. Omitted levels default to `could`.

```json
"requirements": {
  "label": "Team needs",
  "description": "Requirements for the first release.",
  "levels": {
    "file_export": "must",
    "live_preview": "should"
  }
}
```
