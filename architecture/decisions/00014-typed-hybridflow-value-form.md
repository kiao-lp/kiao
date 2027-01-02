---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-03
tags: ["dashboard", "hybridflow", "forms", "json-schema"]
triggers: ["typed value editor", "compact form", "react-jsonschema-form", "valuesType", "outputType", "valueType"]
---

# 00014 — Dashboard renders typed Hybridflow values with RJSF and Ant Design.

## Context and Problem Statement

A reviewer should be able to request changes and add a name without writing JSON.
Board and workflow values, Value cards and task outputs can all carry a JSON Schema.
Which renderer can turn those schemas into compact Ant Design forms with labelled
choices, nested lists and validation messages while retaining the existing JSON editor?

## Considered Options

* **A1. Use React JSONSchema Form (RJSF) with Ant Design.** Generate fields from the schema
  with `@rjsf/antd`. Customize templates for compact layouts and add controls for tuples and
  values with no declared type.
* **A2. Use JSON Forms.** Describe groups and layouts in a UI schema. Register Ant Design
  renderers for fields, lists and errors alongside the React integration.
* **A3. Build a renderer directly with Ant Design.** Resolve schema references and branches in
  Dashboard, map each type to a control, implement nested list editing and associate
  validation errors with the corresponding fields.

## Decision Outcome

We chose **A1** because RJSF generates common fields using Dashboard's existing controls
and lets us replace individual fields. The React renderers evaluated for JSON Forms
used Material or Vanilla, so we would have needed an Ant Design set. A custom renderer
would also have to interpret each schema. The form and JSON views share one value.

See [Typed Hybridflow values](/exchange/dashboard/docs/plugins/hybridflow/typed-values.md) for the working rule.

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

## More Information

[RJSF templates](https://rjsf-team.github.io/react-jsonschema-form/docs/version-6.11.1/advanced-customization/custom-templates/)
describe how to customize generated controls. JSON Forms separates
[layout](https://jsonforms.io/docs/uischema/) from [renderer sets](https://jsonforms.io/docs/renderer-sets/).
