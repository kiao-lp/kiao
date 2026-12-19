---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Flow node templates

[Board guide](README.md) · [Clipboard guide](clipboard-and-archive.md)

## Author a multi-part description

Turn on **Multi-part template** next to the status selector on an editable task.
The **Spec** tab opens the template editor in place of the description field. Task
templates start with `## Root` and use the task's title to identify them on the board.
The existing description goes into Root if it has no template structure yet. If the
description has a Root `textTemplate` block, a dialog offers to use the existing template,
put the entire description in Root, or cancel. The switch and the description travel
together when the node is copied.

## Instantiate a clipboard copy

Choose **Instantiate here** on the board after copying one card, a selection, or a workflow.
One panel shows the shared variables, the optional sections for each marked description,
and a preview of the filled fields. **Instantiate** creates the entire copy in one action.
New instances of draft AI and Human tasks start as **Ready**.
**Cancel** discards the copy.

Use `${...}` variables in the workflow name, its folder and file links, card titles and tags,
task descriptions, success criteria and task folder settings, note text, and role descriptions
and people. A marked description uses its own Root and sub-templates. An unmarked
description uses the entire Markdown description as Root.

A title such as `Review ${project:text}` asks for `project` even when the title is its only
use. The same answer fills every use of `project` in the copy. Enter a DCMS link or drop a
file to use its name in the title with `${brief:file.name}` and its link in the description
with `${brief:file}`.

Prefix an expression with a backslash to keep it literal. For example, `\${HOME}`
becomes `${HOME}` without asking for a value. With only literal escapes, **Instantiate here**
pastes directly. **Paste here** copies the template source, including any escapes.
