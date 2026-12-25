---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Status and chat

[Board guide](README.md) · [Playing nodes](playing-flow-nodes.md)

The runner and editor update a node's status; the runner also attaches its conversation:

```json
{ "id": "task-1", "title": "Write the plan", "status": "done", "chat": "conversation-id" }
```

| Status | Meaning | Color |
| --- | --- | --- |
| `draft` | Task still being written | Grey |
| absent or `ready` | Eligible to start when settings and prompt are complete | Amber |
| `todo` | Human work to do | Teal |
| `blocked` | External dependency reported by the task's agent or set by the user | Pink |
| `running` | Taken by a run, or human work in progress | Blue |
| `waiting-refresh` | Held until the usage window for the harness account reopens | Orange |
| `interrupted` | Stopped before completion | Violet |
| `done` | Work completed; agent answer remains in the conversation | Green |
| `error` | The agent reported a failure, or execution failed to complete | Red |

`ready` is omitted on write for compatibility with older boards. The runner writes `running`
before sending the prompt, persists usage waits and records terminal state. A stopped,
replaced or abandoned run leaves unfinished work `interrupted`. Usage exhaustion does not
mean completion; see [usage waits](playing-flow-nodes.md#waiting-for-a-usage-limit).

An AI task's agent can choose `done`, `blocked` or `error` in its final reply. The conversation
keeps the agent's explanation. Return a blocked task to Ready once its dependency is resolved.

Configured executable flow nodes in Ready or Done can play. The active AI task, Scheduler, Harness
usage event or Bitbucket event can show its run's Stop. Use **Chain runs** for Shutdown,
parallel gateways and exclusive gateways.
AI task inputs are editable in Draft or Ready and read-only in other states (`taskInputsReadOnly`).
Human tasks offer Work in To do, In progress and Done (`canWorkOn`).

Task cards use a fixed 3 px status stripe, avoiding layout shifts. Error has a full red outline;
active execution uses the accent outline. Symbol nodes use their ring. Each status has a glyph;
Ready uses a circled play triangle. The editor's status glyph opens a dropdown on the same bar
as Spec, Options and Result. The dropdown highlights the
current status, and its labels and glyphs use the card colors.
[flowNodeStatus.ts](../../../exchange/dashboard/src/plugins/hybridflow/flowNodeStatus.ts) defines states and gates.

## Conversation lifetime

A Ready task can reuse its primary conversation. Replaying a Done AI task replaces the
primary link and keeps the previous transcript in Conversations. Secondary links survive a replay. A Continue
link can supply a new fork of the predecessor's current-run conversation. The runner saves the
conversation ID before sending the prompt so the user can follow the live turn. Run notifications
refresh the board while the selected editor stays open.

When a task has one linked conversation, click the card's **speech bubble** to open it.
With several linked conversations, **left-click the double speech bubble** to open their menu.
The primary conversation appears first when the task has one. Select a title to open that
conversation. Archived conversations open in a transcript preview.

In **Options**, AI and Human tasks list all linked conversations. **Forward content** fills the
editable first prompt with the task reference and description. **Conversation** opens an empty
conversation. Both actions open the agent picker. Click an effort level for your agent and
model to create the conversation and link it to the task.
Check **Primary** to use a conversation for playback. Unchecking the box keeps it linked as a
secondary, including when it is the task's only conversation.
The table also offers archive, restore, unlink and delete. Unlink keeps the transcript.

Delete, Cut and Archive can ask about conversations no remaining live node on the board uses;
see [removal rules](clipboard-and-archive.md). They never silently delete transcripts.
