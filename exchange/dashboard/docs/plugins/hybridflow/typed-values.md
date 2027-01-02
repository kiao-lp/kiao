---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Typed Hybridflow values

Use **RJSF with Ant Design** for the form inside one Hybridflow value editor. Open typed
values in **Form** by default. A small floating toolbar stays in the lower-right corner
of the editor as its contents scroll. Its keyboard-accessible buttons identify **Form**
and **JSON** and indicate the selected view. JSON opens the existing CodeMirror editor.

Use the form for board and workflow **Values**, the value of a typed **Value** card and
the output someone enters in **Work**. The **Result** tab shows saved task and typed script
outputs with the same field and choice labels in read-only mode. For a script, show the
export alongside the terminal history. A field named `exitCode` in the export belongs to
the data. The terminal reports the process exit code. Schema authors define the fields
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
  owns field-level autosave for group values and explicit submission for Human and Hybrid tasks.
  If a schema is unavailable, show the saved value with labelled entries and let the
  reader retry loading the form. [Board synchronization](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md)

Use the declared schema dialect, with Draft 2020-12 as the default to match the runner.
In RJSF 6 this requires selecting the corresponding Ajv validator. Validate the original
schema even when a field needs a custom control. [Runner output contract](/operation/worker/internal/hybridflow-runner/boards/structured_output.go) · [RJSF validation](https://rjsf-team.github.io/react-jsonschema-form/docs/version-6.11.1/usage/validation/)
