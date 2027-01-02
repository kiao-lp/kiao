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

To share a picture that stays unchanged when the board changes, use
[Copy visible board as Markdown](../dcms/hybridflow-boards.md).

Drag a board from **Boards** into a Markdown editor or conversation. The drop inserts a
link such as `[Release](/hybridflow/boards/release)`. Following it opens **Board** and
keeps your document open.

Select a card to open **Flow node** beside **Board**. The browser address includes
`/hybridflow/boards/release/flow-nodes/<node-id>`. Back and Forward restore the selected
node. In Markdown, use the part starting with `/hybridflow/` so the link works at any
Dashboard mount point. When renaming a board, keep its **Board ID** to preserve shared links.

## Board and task guides

- [The board](board.md) : arrange cards and read their links.
- [Editing flow nodes](editing-cards.md) : select cards and edit their properties.
- [Workflows](workflows.md) : group cards and share values.
- [Tags](tags.md) : label and filter cards.
- [Clipboard and archive](clipboard-and-archive.md) : copy, move, clone or archive cards.
- [Flow node types](flow-node-types.md) : choose a task, event or gateway.
- [Settings](settings.md) : select the agent, runner and working folder.
- [Flow node templates](flow-node-templates.md) : save and reuse a task definition.
- [Card tests](card-tests.md) — run and compare saved examples on Script and AI cards.
- [Playing flow nodes](playing-flow-nodes.md) : start, stop, resume and inspect chain runs.
- [Status and chat](status-and-chat.md) : check progress and open linked conversations.
- [On success](on-success.md) : choose what follows a successful task.
