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
conversations. Its caption holds the filter and the archive and delete actions for the checked
conversations. Dashboard remembers the filter across reloads.

Starting a conversation while the board is visible and the filter is on creates a draft AI task
on that board. The new conversation is its primary conversation. The task uses the first line of
the prompt sent from the empty composer or the creation date for an empty conversation.
Forking from a filtered board or opening a conversation outside the current filter turns the
filter off so the conversation is visible.

## Starting, pinning and forking

In a task’s **Options** tab, the **Conversations** table opens linked conversations and offers
archive, restore, unlink and delete. Archived conversations keep their task link and open in a
transcript preview. Deleting a conversation removes its transcript and its links to every task.

**New conversation** and **New with content** open the agent picker and create a secondary
conversation. Worker resolves the task folder, captures the chosen agent publication and records
the board and flow node where the conversation started. **New with content** seeds the new
conversation's composer with the task route and the Markdown description.
For manual turns, worker looks up the currently linked tasks, including links migrated from
older boards. It uses the creation reference if the board store is unavailable. During playback
the agent receives the reference of the task being played. Checking **Primary** selects the conversation
used by the task runner. Unchecking it leaves all conversations linked as secondaries.

In the Conversations toolbar, **New conversation** opens the shared agent catalogue. Choosing an
agent and model there creates the conversation at once, with no confirmation step. Sending a draft
from the empty composer opens the same picker. Dashboard creates the conversation in the current
folder and worker captures the selected agent’s latest publication. Each turn loads its instructions, skills and
MCP tools through the same runner as board tasks. Model and profile come from the publication.
The composer offers reasoning effort, permissions and extended thinking for the next turn; a
microphone beside them dictates into the message box.

The Dashboard tab keeps one text draft per conversation and one for starting a new conversation.
The composer restores the matching draft when the user switches conversations or returns to the panel.

The response token limit button displays the selected value and opens a 4 × 4 grid with **None**
and the first 15 distinct positive Fibonacci values multiplied by eight. The panel remembers the
choice per conversation while it is open.
A numeric choice asks the agent to keep all visible replies for the turn within the selected
budget. The worker adds that instruction to the model prompt and records the user’s original text.

Every cell of that catalogue reads **Select**: the column header carries the harness, the model
or the Pi profile, and the row heading the agent.

**Use local draft** includes unpublished agents and uses the selected agent’s working tree.
Worker saves its current instructions, skills and MCP tools when creating the conversation.
The composer uses this snapshot for subsequent turns.

Pinning stores `pinned` on the conversation record and opens it in its own column beside the
main switcher. The layout travels across browsers; it does not affect execution. Columns may
use the full available width, keeping the resize handle reachable.

Forking from a user message opens the agent picker with the source agent preselected. The new
conversation copies the transcript up to the selected message and restores that message to the
composer. Native session continuity depends on the selected agent’s harness and profile.
**Fork with an agent** also continues from the end of a transcript created before agent selection
was introduced, or when the source harness is unavailable.

## Read and steer a turn

Open the conversation details for its captured agent, options and folders. **Conversation
folder (DCMS link)** points into the file store. **Working directory** gives the absolute path
as seen by the worker. Use a message’s copy control to copy its Markdown text.

The composer’s permission mode applies to the next turn. With **Manual**, the turn waits for
you to allow or deny requests. **Manual live** allows the request if the displayed deadline
passes before you respond. The bypass option runs without approval prompts. If the agent asks
a question, answer it in the transcript to continue.

While a turn runs, **Send** gives the agent a text instruction at the next opportunity. Use
**Stop** to stop the turn.

## Usage and sign-in

Open **Usage** to refresh the quota gauges for a harness. The **filled bar** shows how much quota
you have used. The **vertical line** shows how much of the period has elapsed before the reset.

If the conversation asks you to sign in to a harness on the worker, follow its authorization
link and paste the resulting code when prompted. [Harness setup](../quick-guide/configuration.md#choose-harness-models)
