---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Settings

[Board guide](README.md) · [Node types](flow-node-types.md)

AI tasks require explicit **agent, effort, permission and task folder** settings before they can
play. Playback never substitutes deployment defaults. Human tasks may specify a task folder.
Use **Board settings → Options** to set defaults for new AI tasks and board conversations.
Successor and chat handoff belong to
[onSuccess](on-success.md).

| Field | Meaning |
| --- | --- |
| `agent` | Managed agent ID. Its publication supplies standing instructions, skills and MCP tools. |
| `harness` | Execution harness chosen in the matrix |
| `model` | Model chosen in a Claude Code, Codex or Mistral Vibe column |
| `profileId` | Worker profile chosen in a Pi column |
| `effort` | Reasoning effort supported by the selected harness and model |
| `permission` | Tool approval mode supported by the agent's harness |
| `folder` | **Task folder** as a DCMS link or a context expression such as `{{boardFolder}}` or `{{workflowFolder}}`. `/` selects the DCMS root and an empty value leaves the setting unset. |
| `runner` | Optional ID of the worker that executes this card and its unassigned successors |

[Runner selection](playing-flow-nodes.md) also applies to Start, Scheduler, Script and Kiao Ready.
Clear the selection to use the current worker. At startup, an unassigned Kiao Ready event
can start on every worker.
An existing conversation keeps its folder path. The runner resolves that path to the absolute
working directory on the worker before each turn.
[Task and conversation folders](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md#dossiers-et-chemins)

## Agent choices

Open **Agent** in the task’s **Options** tab. Find the agent’s row and the column for the
model or Pi profile. Click a **reasoning effort** button there to set all three choices at once.
For example, **Med** selects Medium. Hover over a button or focus it with the keyboard to
read the full level, agent and model or profile.

Each model’s effort levels appear on one line. On narrow screens, **scroll horizontally**
or press **Tab** to reach the other buttons. The agent names stay visible.
Pi uses the profile’s default model.
Reopening the picker highlights the saved level. To change just the level, use **Effort**.
Changing the harness also clears the permission mode, so choose one for the new harness.

The harness panel in Tools controls the active models and their default. Changing the model
on a task with a conversation forks that conversation on its next play.

A missing agent retains its ID on the AI task. Choose another agent in its options or use
**Reinstall agent…** to clone its repository again. See [Agents and runners](agents.md).

## Creation and conversion

| Gesture | Settings written |
| --- | --- |
| Create an AI task from the canvas | Copy the board’s agent selection, effort and permission mode when set |
| Convert an existing flow node to AI | Retain an explicit agent selection or choose one in settings |
| Convert away from AI | Remove the agent selection, effort and permission. Keep the runner if the new type supports it. |
| Convert away from a task | Also remove folder |

Explicit choices on a new task take precedence. Fill in any missing agent, effort or permission
mode in **Options** and choose the task folder in **Spec**. Later edits to the board defaults
leave existing tasks unchanged.
Empty setting values are omitted when serialized.

## Folder input and display

The folder field appears on AI and Human tasks, with a required warning only for AI. It accepts
a dragged folder or the parent folder of a dragged file (`droppedFolder`); see
[file drag and drop](../../../exchange/dashboard/docs/core/files/file-drag-drop.md).

An AI task’s card shows its agent name once the run settles. Folder, effort and permission remain in the editor;
a missing required value produces a warning on the card and highlights the field to fix.
