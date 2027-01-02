---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Workflows

[Board guide](README.md)

A workflow names a group of flow nodes; a node belongs to at most one. The board computes a
rectangle around its members. It has no independent position, chain or status. Moving a member
updates its bounds; dragging the rectangle moves its members. Rectangles sit behind arrows
and cards.

Use **Create workflow** in a card's menu to group the targeted flow nodes. The unnamed workflow opens in the
Workflow panel for naming. Flow nodes created, pasted or instantiated inside a workflow rectangle join that workflow.
Choose **Delete workflow** in the Workflow tab bar to ungroup its flow nodes and keep their positions.
Deleting its last member removes the empty rectangle.

## Values, folders and files

Boards and workflows are nested context groups. Open **Board settings** beside the back arrow
or select a workflow on the canvas to edit its group. The name, **Short description** and
**Folder** each span the full panel width above **Files** and **Values**. Each panel can be moved independently.

Select a type beside **Values** to open its form. Types can come from any board. Enter values
using the labelled fields, choices and lists. Changes save automatically. Use **Form** and
**JSON** in the lower-right corner to switch views. **Free JSON** opens the source editor
for values without a type.

The workflow name can reference **Values**. With `issueId` set to `KIAO-42`, the name
`UAT de {{workflow.issueId}}` appears on the board as `UAT de KIAO-42`. The name field stores the expression.

A task reads `{{board.key}}` or `{{workflow.key}}` from the named group. With `{{context.key}}`,
the workflow takes precedence for each top-level key, including an empty string, `false` or `null`.
An ungrouped task reads the board context. A workflow value can refer to the board. For example,
set `issueId` to `KIAO-42` and **Folder** to `/reviews` on the board, then set the workflow folder
to `{{boardFolder}}/{{context.issueId}}` to obtain `/reviews/KIAO-42`.

Enter a DCMS link or expression in **Folder**, or drop a folder from the **File tree**. Drop
source files or directories in **Files**. Give the sources distinct names within each group.
A **Start** or **Kiao Ready** event prepares the board first, then its workflow. For each destination,
it creates a missing directory and copies the sources under their original names, including
hidden files and subfolders. An empty source list creates an empty directory. An existing
directory is reused with its current contents.

To remove the working directory at the end of the chain, put **End** in the same workflow
as the start event and enable **Delete workflow folder** on End. End deletes the directory
that the start event created at the workflow's resolved path. It keeps a pre-existing directory.

Use `{{boardFolder}}` and `{{workflowFolder}}` in task folders, descriptions and links.
For example, `[Brief](<{{workflowFolder}}/brief.md>)` opens the workflow copy.

Right-click the rectangle and choose **Move to...** to transfer the workflow to another board.
Use **Copy workflow as JSON** to copy its flow nodes, folder and file references.
Use **Instantiate here** on the destination board to fill the workflow and card fields in
one panel. See [Clipboard guide](clipboard-and-archive.md).
