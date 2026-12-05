---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-03
tags: ["dashboard", "hybridflow", "forms", "json-schema"]
triggers: ["typed value editor", "compact form", "react-jsonschema-form", "valuesType", "outputType", "valueType"]
---

# 00080 — Typed Hybridflow values open in a compact form.

## Context and Problem Statement

A person completing a Human task may know exactly which decision to record and who to
notify without knowing how to write JSON. Board and workflow values, Value cards and task
outputs can all have a JSON Schema. Their readers and editors need field names, choices
and instructions in the language of the task. People who edit JSON also need the existing
source editor.

## Considered Options

| Option | Fit for Dashboard |
| --- | --- |
| React JSONSchema Form (RJSF) with its Ant Design theme | Generates controls for ordinary schemas. Custom templates and fields can provide compact spacing, named list actions and specific controls where the generated form falls short. [RJSF templates](https://rjsf-team.github.io/react-jsonschema-form/docs/version-6.11.1/advanced-customization/custom-templates/) |
| JSON Forms | Its UI schema supports groups and layouts. Its published React renderer sets use Material or Vanilla. Matching Dashboard's Ant Design controls would require integrating another set of renderers. [UI schema](https://jsonforms.io/docs/uischema/) · [Renderer sets](https://jsonforms.io/docs/renderer-sets/) |
| Build a form renderer with Ant Design | Gives Dashboard control over every interaction. It also makes Dashboard responsible for generating fields, resolving schema branches and references, editing nested lists and associating validation errors with controls. |

## Decision Outcome

Use **RJSF with Ant Design** for the form inside one Hybridflow value editor. Open typed
values in **Form** by default. A small floating toolbar stays in the lower-right corner
of the editor as its contents scroll. Its keyboard-accessible buttons identify **Form**
and **JSON** and indicate the selected view. JSON opens the existing CodeMirror editor.

Use the form for board and workflow **Values**, the value of a typed **Value** card and
the output someone enters in **Work**. The **Result** tab shows the saved task output
with the same field and choice labels in read-only mode. Schema authors define the fields
on a schema Value card.

- Use schema titles for field, group and choice labels, descriptions for help, and readable
  field names when titles are absent. Authors can give stored codes meaningful choice labels.
  A person can select **Request changes**, choose **Add a reviewer** and enter a name.
  A missing name gets **Enter the reviewer's name** beside its field.
- Use controls suited to the answer, including yes/no choices, numbers, dates and lists.
  Keep an unanswered question distinct from an explicit **No** where the schema allows both.
  For open-ended values, offer named entries, lists and ordinary value choices. For tuples
  with differently typed positions, label and edit each position according to its schema.
- Both views share the value. Opening a view or switching modes must never save library
  defaults over existing data. Preserve extra properties and unfinished drafts. The host
  owns field-level autosave for group values and explicit submission for Human tasks.
  If a schema is unavailable, show the saved value with labelled entries and let the
  reader retry loading the form. [Board synchronization](00017-board-merge-on-run.md)

Use the declared schema dialect, with Draft 2020-12 as the default to match the runner.
In RJSF 6 this requires selecting the corresponding Ajv validator. Validate the original
schema even when a field needs a custom control. [Runner output contract](/operation/worker/internal/hybridflow-runner/boards/structured_output.go) · [RJSF validation](https://rjsf-team.github.io/react-jsonschema-form/docs/version-6.11.1/usage/validation/)

### Confirmation

An isolated Chromium prototype ran RJSF 6.11.1 with Dashboard's React 19.3.1 and Ant
Design 6.7.2. At 320 pixels wide it displayed a labelled decision, added and removed
reviewers through a local schema reference, showed a missing-name message beside the
field, submitted the selected code and displayed the result read-only.

Two findings affect implementation. RJSF initially selected the first titled choice,
**Approve**, on opening the form. Setting `constAsDefaults` to `skipOneOf` made the
person choose explicitly. With `Ajv2020`, validation correctly distinguished valid and
invalid `prefixItems` tuples. The stock form offered no inputs for their positions.
A schema with no declared fields or type displayed a technical diagnostic. These cases
need dedicated form controls. [RJSF form options](https://rjsf-team.github.io/react-jsonschema-form/docs/version-6.11.1/api-reference/form-props/)

For usability acceptance, ask someone who has never edited JSON to request changes,
add a reviewer, correct an omitted name and find both answers in the saved result.
They should be able to complete the task using only the form.
