---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Settings

[Board guide](README.md) · [Node types](flow-node-types.md)

AI tasks require explicit **agent, effort, permission and task folder** settings before they can
play. Playback never substitutes deployment defaults. Human tasks may specify a task folder.
Only tasks use these settings. Successor and chat handoff belong to
[onSuccess](on-success.md).

| Field | Meaning |
| --- | --- |
| `agent` | Managed agent ID. Its publication supplies standing instructions, skills and MCP tools. |
| `harness` | Execution harness chosen in the matrix |
| `model` | Model chosen in a Claude Code, Codex, Muse or Mistral Vibe column |
| `profileId` | Worker profile chosen in a Pi column |
| `effort` | Reasoning effort supported by the selected harness and model |
| `permission` | Tool approval mode supported by the agent's harness |
| `folder` | **Task folder** as a DCMS link or a context expression such as `{{boardFolder}}` or `{{workflowFolder}}`. `/` selects the DCMS root and an empty value leaves the setting unset. |
| `runner` | Optional runner ID; a pinned AI task runs only on that machine |

A runner pin is independent of playability. Without a pin, the task runs where Play is pressed.
An existing conversation keeps its folder path. The runner resolves that path to the absolute
working directory on the worker before each turn.
[Hybridflow concept catalog](../../../agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/concepts.md)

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
| Create an AI task from the canvas | Choose an agent, model and effort in **Options** |
| Convert an existing flow node to AI | Retain an explicit agent selection or choose one in settings |
| Convert away from AI | Remove the agent selection, effort, permission and runner |
| Convert away from a task | Also remove folder |

New AI tasks start with effort and folder unset. Choose the effort in **Options** and
the folder in **Spec**.
Empty setting values are omitted when serialized.

## Folder input and display

The folder field appears on AI and Human tasks, with a required warning only for AI. It accepts
a dragged folder or the parent folder of a dragged file (`droppedFolder`); see
[file drag and drop](../../../exchange/dashboard/docs/solution-design/core/files/file-drag-drop.md).

An AI task’s card shows its agent name once the run settles. Folder, effort and permission remain in the editor;
a missing required value produces a warning on the card and highlights the field to fix.
