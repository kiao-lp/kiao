---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Flow node templates

[Board guide](../README.md) · [Clipboard guide](clipboard-and-archive.md)

For an editable Markdown description, the task toolbar in the **Flow node** panel offers an Instantiate
template icon immediately to the left of Archive, available from Spec, Options and Result.
Clicking it lists the templates. Choose one to open its instantiation panel.
Templates are `.temp.md` files in the flat `kiao-user-config/flow-node-templates` folder,
edited by `template-edit` with its variables, optional sections and value providers. The
file can start with a name as a level-one heading or directly with `## Root`. The selected
template lives in the panel draft.

## Templates carried by a node

Turn on **Multi-part template** next to the status selector on an editable task.
The **Spec** tab opens the template editor in place of the description field. Task
templates start with `## Root` and use the task's title to identify them on the board.
The existing description goes into Root if it has no template structure yet. If the
description has a Root `textTemplate` block, a dialog offers to use the existing template,
put the entire description in Root, or cancel. The switch and the description travel
together when the node is copied.

Choose **Instantiate here** on the board after copying one card, a selection, or a workflow.
One panel shows the shared variables, the optional sections for each marked description,
and a preview of the filled fields. **Instantiate** creates the entire copy in one action.
**Cancel** discards the copy.

Use `${...}` variables in the workflow name, its folder and file links, card titles and tags,
task descriptions, success criteria and task folder settings, note text, and role descriptions
and people. A marked description uses its own Root and sub-templates. An unmarked
description uses the entire Markdown description as Root.

Prefix an expression with a backslash to keep it literal. For example, `\${HOME}`
becomes `${HOME}` without asking for a value. With only literal escapes, **Instantiate here**
pastes directly. **Paste here** copies the template source, including any escapes.

## Built-in templates

The menu highlights **AI** or **Human** for the task's type until a template is chosen.
Non-task types and read-only tasks have no template menu.

When a board opens, Dashboard creates missing defaults and preserves existing store files.
The AI template uses the task description followed by an optional instruction to commit
completed work without pushing.

```text
${flowNodeDescription}

${commit}
```

The Human template contains only `${flowNodeDescription}`.

## Instantiation

When applying a template file, `${flowNodeDescription}` and `${flowNodeTitle}` come live
from the task draft. Other answers use `@kiao-dashboard-kit/template-fields`, shared with
the template editor and retained across reloads in the browser tab.

Choosing a template opens a panel over the currently displayed central host, with inputs on the
left and rendered Markdown on the right. Its Instantiate action replaces the description
through the panel's normal write path. Copy is disabled; no separate file is created.
Cancel returns to the previous panel without changing the description.

The panel has no mask or focus trap, so surrounding controls and file drops remain usable.
A stable stack ID prevents duplicate panels. The preview sees live changes to the task
behind it.

The runner reads the resulting task text.
