---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-03
tags: ["dashboard", "hybridflow", "forms", "json-schema"]
triggers: ["typed value editor", "compact form", "react-jsonschema-form", "valuesType", "outputType", "valueType"]
---

# 00020 — Typed Hybridflow values open in a compact form.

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

Chosen option: "React JSONSchema Form (RJSF) with its Ant Design theme", because it generates
fields from the schema and supports custom controls for cases the standard form cannot handle.
Typed values share one editor with a form and a JSON view.

See [Typed Hybridflow values](/exchange/dashboard/docs/solution-design/plugins/hybridflow/typed-values.md) for the working rule.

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
