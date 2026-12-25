---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Boards, tasks and workflows

[User manual](../README.md)

## Open a board

Reveal **Boards** through **Tools → Show**. Choose a board from the list. Use the **+** and
**Reload the boards** buttons in the tab bar to create a board or folder and refresh the list.
The **Board** panel displays its canvas. You can open a board address directly to return to the
same board. Boards require a configured service. [Installation options](../quick-guide/components-and-installation.md)

On the canvas, create a flow node and open it in the **Flow node** panel to describe the work.
Use the card’s play control when the task is ready. Connect cards to define what follows each
successful step.

## Share a board or flow node

Drag a board from **Boards** into a Markdown editor or conversation. The drop inserts a
link such as `[Release](/hybridflow/boards/release)`. Following it opens **Board** and
keeps your document open.

Select a card to open **Flow node** beside **Board**. The browser address includes
`/hybridflow/boards/release/flow-nodes/<node-id>`. Back and Forward restore the selected
node. In Markdown, use the part starting with `/hybridflow/` so the link works at any
Dashboard mount point. When renaming a board, keep its **Board ID** to preserve shared links.

## Organize a board

- [Arrange cards and read the links on the board](board.md)
- [Edit and select flow nodes](editing-cards.md)
- [Group cards and share values in a workflow](workflows.md)
- [Tag and filter cards](tags.md)
- [Copy, move, clone and archive](clipboard-and-archive.md)

## Define and run tasks

- [Choose a task, event or gateway](flow-node-types.md)
- [Choose the agent, runner and working folder](settings.md)
- [Reuse flow node templates](flow-node-templates.md)
- [Run, stop, resume and inspect chain runs](playing-flow-nodes.md)
- [Read status and linked conversations](status-and-chat.md)
- [Choose what happens on success](on-success.md)
