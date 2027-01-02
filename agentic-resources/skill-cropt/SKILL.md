---
name: cropt
description: Create or edit a Criteria × Options Matrix (.cropt.json). Use when the user wants to compare options against criteria, set MoSCoW requirements, assess an option, or explain a matrix score.
---

# Criteria × Options Matrix

A `.cropt.json` document compares options such as tools, products or approaches
against shared criteria. In Dashboard, **criteria** are rows, **options** are
columns, and an **assessment** describes how well an option meets a criterion.

## File format

The document has two required arrays, `criteria` and `options`, and one
optional `requirements` profile. IDs are unique within each array. Use
snake_case criterion IDs as keys in assessment and requirement maps.

- **Criterion** has an `id`, a short `label` and an optional `description`
  shown below its label.
- **Option** has an `id`, a `label` and an `assessments` object keyed by
  criterion ID.
- **Assessment** is a level string or an object with `level` and an optional
  Markdown `comment`. Put the evidence or setup steps in the comment. Dashboard
  shows the level and comment in one tooltip. Exported SVGs show comments on
  hover.
- **Requirements profile** has a `label`, an optional `description` and a
  `levels` object mapping criterion IDs to MoSCoW levels. Omitted levels
  default to `could`.

## Scoring

An assessment describes the effort needed to meet a criterion.

| Level | Display label | Score | Meaning |
| --- | --- | ---: | --- |
| `ootb` | Out of the Box | 3 | Meets the criterion with standard capabilities. |
| `configuration` | Configuration | 2 | Meets the criterion through settings. |
| `customization` | Customization | 1 | Meets the criterion through code, plugins or integration. |
| `not-supported` | Not Supported | 0 | The option cannot meet the criterion acceptably. |

Assess each criterion you can substantiate. An omitted assessment shows as
unassessed and contributes zero. Use `not-supported` when the evidence
supports that judgment.

| Requirement level | Weight |
| --- | ---: |
| `must` | 8 |
| `should` | 4 |
| `could` | 2 |
| `wont` | 0 |

The option's score is the sum of `requirement weight × assessment score` for
its criteria. The red tint in each cell follows the gap to full points for
that requirement. Changes in the **Requirement** column are temporary and
apply to the current SVG export. Use `requirements.levels` in **JSON source**
to save initial levels.

## Example

```json
{
  "criteria": [
    { "id": "file_format", "label": "Plain-text file format", "description": "Readable in version control" },
    { "id": "live_preview", "label": "Live preview", "description": "Updates while editing" },
    { "id": "diagrams", "label": "Architecture diagrams" }
  ],
  "options": [
    {
      "id": "tool_a",
      "label": "Tool A",
      "assessments": {
        "file_format": "ootb",
        "live_preview": "ootb",
        "diagrams": "configuration"
      }
    },
    {
      "id": "tool_b",
      "label": "Tool B",
      "assessments": {
        "file_format": "customization",
        "live_preview": { "level": "configuration", "comment": "Enable the **Preview** setting." },
        "diagrams": "not-supported"
      }
    }
  ],
  "requirements": {
    "label": "Team needs",
    "description": "Requirements for the first release.",
    "levels": {
      "file_format": "must",
      "live_preview": "should"
    }
  }
}
```

## Edit a matrix

- When **adding a criterion**, give it a stable ID and update the options'
  assessments where evidence is available. Add its requirement level if the
  default does not fit.
- When **adding an option**, fill out its assessments against the same criteria.
- When **changing an assessment**, keep or update the author's evidence in
  the Markdown comment.
- When **removing a criterion**, remove its ID from the assessments and the
  requirements profile.
