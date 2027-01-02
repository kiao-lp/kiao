---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Workflows

A **workflow** names a group of cards. Dashboard draws a rectangle around its members.
Links determine execution order.

| Operation | Tool |
|---|---|
| Create and assign members by their card IDs | `workflow_create` with `flowNodes` |
| Read or rename a workflow | `workflow_get` or `workflow_patch` |
| Copy or paste a group and its cards | `workflow_copy` or `workflow_paste` |
| Change a card's group | `board_patch_card` with `workflow` |
| Delete a group and retain its cards | `workflow_delete` |

Each card belongs to at most one workflow on its board. Creating a group with already-grouped
members moves them. Use an empty workflow ID to ungroup a card.

## Nested context groups

Read the outer group in `board_get.board` and the inner group with `workflow_get`.
Both accept a `values` object and `files` on creation. Edit them with `board_patch` or
`workflow_patch`. Use `setValues` and `removeValues` for top-level keys. A supplied `files`
list replaces the previous list. Use `ifMatch` when replacing it.

A task reads `{{board.key}}`, `{{workflow.key}}` or `{{context.key}}`. The nearest group
defining the top-level key wins, including a JSON null. Workflow values can refer to board
values. An exact reference preserves its JSON type. For example:

```json
{"boardFolder":"/reviews","values":{"issueId":"KIAO-42"},"files":["/templates/brief.md"]}
```

```json
{"workflowFolder":"{{boardFolder}}/{{context.issueId}}","values":{"brief":"{{boardFolder}}/brief.md"}}
```

Start and Kiao Ready prepare the board folder, then the workflow folder. Each configured, missing
folder is created with its selected files or directories under their original names. An
existing directory is reused as it stands. A folder with no files is created empty.
Tasks can use `{{boardFolder}}` and `{{workflowFolder}}` in links and working folders.
[Task assignments and structured results](../structured-data.md)

For reuse on any board, see [copying](copying.md) and [description templates](templates.md).
