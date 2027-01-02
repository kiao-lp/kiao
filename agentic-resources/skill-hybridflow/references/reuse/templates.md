---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Instantiate Hybridflow templates

Use `${...}` variables in the fields to fill when copying a board, workflow or selection.
Use **Multi-part template** in Dashboard to give a task description a Root and optional sections
in the template-lang format. [Structured data](../structured-data.md) defines the placeholders
evaluated when an AI task runs.

## Instantiate a board, workflow or selection

Call `board_instantiate` with a source handle and `preview:true`. Select a `workflow`, exact `cards`, a `chain` root, or supply the `name` for a whole-board copy. The preview reports shared variable expressions, per-field optional sections, and missing inputs. Request `includeRendered:true` to inspect filled fields. Supply `answers` once for the selection. A string answers a plain variable. A typed answer such as `{"type":"file","value":"/docs/review.md","object":{"name":"review.md"}}` also supplies named fields.

```json
{"source":"patterns","workflow":"<workflow-id>","destination":"release","answers":{"project":"Atlas"},"preview":true}
```

Pass the chosen section IDs per field, for example `"sections":{"node-0-1":["checkLinks"]}`, using the keys from the preview. Optional sections default to their fallback text. Shared answers apply across titles, executable-node tags, task descriptions, criteria, task folders, notes, role descriptions and people, and workflow names, folders and file paths. Whole-board copies also fill the board name, folder and file paths. A multipart body uses its Root and sub-templates. The filled copy contains the rendered Markdown and clears the multipart switch. Prefix a literal template expression with a backslash to keep it literal.

Repeat with the same selection and answers, `preview:false` and optionally pass the returned `fingerprint` as `ifSource`. An unresolved expression prevents the write. `setValues` supplies top-level shared values on the copied board or workflow. Runtime expressions such as `{{context.project}}` stay in the copy until execution. [Context groups](workflows.md)

Dashboard's **Instantiate here** presents one form for the selection. A raw `workflow_paste` imports the clipboard text as supplied. [Copy rules](copying.md)
