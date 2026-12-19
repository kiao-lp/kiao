---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Conversations

[User manual](../README.md) · [Boards, tasks and workflows](README.md)

Open **Conversations** to send a message to an agent, or open a task’s conversation to work in
the context of that task. [Choose an agent or configure a harness](agents.md)

## Board filter

The **Conversations** tab strip holds **Board filter**, **New conversation** and **Manage conversations**.
The filter is on by default. While a board is visible, the switcher and pinned panes
show the primary and secondary conversations linked to its AI and Human tasks. When no board
is visible, they show conversations without a task reference on any board. Archived tasks and
boards still count.
The **Manage conversations** dialog uses the same switch for its list, including archived
conversations. **Remove selected conversations** opens one choice for the checked conversations.
Dashboard remembers the filter across reloads.

Starting a conversation while the board is visible and the filter is on creates a draft AI task
on that board. The new conversation is its primary conversation. The task uses the first line of
the prompt sent from the empty composer or the creation date for an empty conversation.
Opening a conversation or creating a fork outside the current filter turns the filter off so the
conversation is visible. A fork linked to the visible board keeps its filter on.

## Starting, pinning and forking

If setup is needed, **Conversations** links to **Extensions and Components** to install and enable a harness
and to **Agentic resources** to install an agent. Each step disappears as you complete it.

**Remove conversation** sits beside Rename and Pin for the selected conversation and in each pinned
pane. Choose **Cancel**, **Delete** or **Archive**. In a task’s **Options** tab, the **Conversations**
table also offers **Remove** and **Unlink**. Archiving keeps task links and makes the transcript
available in a preview. Use **Restore** to return an archived conversation to the switcher.
Deleting removes the transcript and its links to every task.

Right-click an AI or Human task card and choose **Start a conversation** to open the
agent picker. Click an effort level for the agent and model you want. The task link and
Markdown description appear in the editable composer, just as with **Forward content** in
**Options**. **Conversation** in
**Options** opens an empty composer. These actions create a secondary conversation.
Worker resolves the task folder, captures the chosen agent publication
and records the board and flow node where the conversation started.
For manual turns, worker looks up the currently linked tasks, including links migrated from
older boards. It uses the creation reference if the board store is unavailable. During playback
the agent receives the reference of the task being played. Checking **Primary** selects the conversation
used by the task runner. Unchecking it leaves all conversations linked as secondaries.

**New conversation** and sending a draft from the empty composer open the same picker.
Find the **agent’s row** and the **model or Pi profile column**, then click a **reasoning effort**
button. That click creates the conversation in the current folder with all three choices.
Hover or focus to read the full level. If the harness lists no levels, **Default** lets it
choose the effort.

The worker captures the agent’s latest publication. Each turn loads its instructions, skills and
MCP tools. In the composer you can still adjust **Reasoning effort**, permissions and extended
thinking for the next turn. The microphone beside them dictates into the message box.

Each **browser tab** keeps its selected conversation when you reload the page or return to the
panel. You can follow a different conversation in each tab while their turns run. A fresh tab
starts with the last conversation chosen for its screen size.

The Dashboard tab keeps one text draft per conversation and one for starting a new conversation.
The composer restores the matching draft when the user switches conversations or returns to the panel.

The response token limit button displays the selected value and opens a 4 × 4 grid with **None**
and the first 15 distinct positive Fibonacci values multiplied by eight. The panel remembers the
choice per conversation while it is open.
A numeric choice asks the agent to keep all visible replies for the turn within the selected
budget. The worker adds that instruction to the model prompt and records the user’s original text.

**Use local draft** includes unpublished agents and uses the selected agent’s working tree.
Worker saves its current instructions, skills and MCP tools when creating the conversation.
The composer uses this snapshot for subsequent turns.

Pinning stores `pinned` on the conversation record and opens it in its own column beside the
main switcher. The layout travels across browsers; it does not affect execution. Columns may
use the full available width, keeping the resize handle reachable.

Forking from a user message highlights the source agent, model and effort when available.
Keep that selection or click another effort button, then choose **Fork conversation**. The new
conversation copies the transcript up to the selected message and restores that message to the
composer. Native session continuity depends on the selected agent’s harness and profile.
**Fork with an agent** also continues from the end of a transcript created before agent selection
was introduced, or when the source harness is unavailable.

When the source is linked to a task, **Task association** offers three choices. **Secondary**
adds the fork to the task and is selected by default. **Primary** makes the fork the conversation
used for playback and keeps the previous primary as a secondary. **None** creates an independent fork.
If several tasks share the source, use **Task to link** to choose which task receives the fork.

Check **Archive the source conversation** to archive the original after the fork succeeds.
This option is available for any fork and starts unchecked. The archived source keeps its
transcript and task links.

## Read and steer a turn

Use **Open task** beside the selected or pinned conversation’s name to open its linked task.
When several tasks share the conversation, choose one by its title and board in the menu.

Open the conversation details for its captured agent, options and folders. **Conversation
folder (DCMS link)** points into the file store. **Working directory** gives the absolute path
as seen by the worker. Use a message’s copy control to copy its Markdown text.

**Ctrl-click** a message or a diagram in a reply to [zoom in on that part](../quick-guide/dashboard.md#adjust-the-zoom).
Press **Escape** to return to the conversation.

The composer’s permission mode applies to the next turn. With **Manual**, the turn waits for
you to allow or deny requests. **Manual live** allows the request if the displayed deadline
passes before you respond. The bypass option runs without approval prompts.

While a turn runs, **Send** gives the agent a text instruction at the next opportunity. Use
**Stop** to stop the turn.

## Answer a form

When the agent needs information, it can leave a form below the conversation. The turn
ends and any linked task waits. You can close the tab and return later. Reopening the
conversation restores the original form. Unsent edits stay in the current tab only.

Fill in the fields or switch to **JSON**. **Send answer** checks your answer and starts
the next turn in the same conversation. **Dismiss** tells the agent you skipped the
form. Sending a separate message also replaces the form. No permission setting
answers a form automatically.

## Usage and sign-in

Open **Usage** and select the **refresh icon** next to the harness name. The **filled bar** shows how
much quota you have used. The **vertical line** shows how much of the period has elapsed before the reset.

If the conversation asks you to sign in to a harness on the worker, follow its authorization
link and paste the resulting code when prompted. [Harness setup](../quick-guide/configuration.md#choose-harness-models)
