---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Conversations panel

Part of the [Dashboard solution design](../../README.md).

With `chatEnabled`, the app-level providers survive navigation. Share the socket,
registry and options across panes. Each pane keeps its own transcript and composer.

The switcher keeps the **current selection per browser tab**. Session storage holds only the
conversation ID, with an empty string for a cleared selection. A tab without a saved selection
starts from `global.chat.activeConversationId` in the screen's view-state document. Only opening
a conversation updates that default. An archived, deleted or pinned selection clears the main
column. A dropped prompt returns to its conversation's draft while the tab keeps its selection.

The [conversations user guide](/docs/user-manual/hybridflow/conversations.md) covers the board
filter, drafts, agent selection, pinning and forks. The worker resolves the currently linked task
for manual turns and the task being played for playback. When board lookup is unavailable, a
manual turn can use the conversation's creation reference.

`useConversationBoardFilter` combines direct board links with the board’s task links.
With no visible board, it excludes IDs from both sets in the worker’s link snapshot.
Only task links enable **Open task**. When filtering by a visible board, the picker starts
from its defaults and both creation paths send `linkToBoard` with the current folder.
The panel refreshes the board before selecting the new conversation.

## Transport and rendering

Preserve the order of [reply blocks](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/turn-replies.md)
across incremental updates and full replays. Transcripts without blocks still display
flat text and tool chips.

The transcript keeps recorded messages separate from the live turn. The socket groups output
deltas before publishing them to the matching pane. Turn boundaries and interactive frames publish
immediately. The switcher subscribes to running status, and each composer reads its own draft.

[Conversation details](../../../src/plugins/hybridflow/conversations/ChatConversationDetails.tsx)
at the start of the transcript show the captured agent, execution defaults, IDs and paths.
The summary and metadata use the theme's control size (`--kiao-control-font-size`).
The instructions use the reading size (`--kiao-font-size`).
**Conversation folder (DCMS link)** identifies the folder within DCMS.
**Working directory** shows the resolved absolute path on the worker.

**Standing instructions** previews the persona from `agentVersion.instructions` before
the first turn. For the latest turn, it displays the stored `instructions` from the
[transcript](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/turn-replies.md) in
`detail.messages`. The opening message has `role: user` and no `between` flag.
When a socket frame identifies a new turn before the transcript refreshes, the panel
withholds the previous record. Show the text verbatim. If `truncated` is set on the prompt,
require `instructionsComplete` before displaying it. Report missing or incomplete copies
as unavailable.

The **truncated** badge marks an assistant record whose reply history hit a storage
limit, which can drop tool calls and results. **Saved input** in the **Conversation** group
reports a storage limit on the latest prompt independently of **Standing instructions**.
The worker marks a cut in the saved message text inline.

The shared preview renders complete top-level `task-status` fences as compact **Done**,
**Blocked** or **Error** badges with the board’s status colors and icons.

Every message carries a copy control that puts its markdown source on the clipboard: a prompt as
it was typed, a reply as its runs of prose in order. Reasoning and tool calls stay out, so what
lands in a markdown file is the text the reader would have selected, with its fences and links
intact. Notices are the service speaking and carry none.

## Permissions, forms and steering

[ChatPermissionRequests](../../../src/plugins/hybridflow/conversations/ChatPermissionRequests.tsx) shows pending calls:

| Mode | UI and service behavior |
| --- | --- |
| `manual` | Park the turn until each request is allowed or denied |
| `manualLive` | Show the service's `decideAt` deadline; allow on expiry unless answered first |
| `bypassPermissions` | No approval prompt; the selector uses warning colors |

The active turn's `start`/`sync` frame supplies its mode; composer settings describe the next
turn. A reload reattaches and receives pending requests in `sync`; they are not persisted
in browser state. At expiry a card says “Allowing…” until `permission_resolved` removes it.

When a [chain run](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/chain-runs.md)
has `canResumeWithPrompt` and its `chat` matches the open conversation, Send asks whether to
continue the board. This covers interrupted turns and failed AI tasks. Accepting sends the
prompt with `resumeRunId`. Declining calls Stop to dismiss the offer and sends an ordinary
prompt. Browser sharing stays disabled while the choice is pending.

During a running turn, Send emits text-only `between` rather than starting another prompt.
The service feeds the CLI's open stdin at its next tool boundary. Effort, permission
and attachment controls stay disabled while Send and Stop remain available. The transcript
records `role: user`, `between: true` and captions it “said mid-turn” above the affected reply.
If the turn ended before delivery, `no_running_turn` restores the text to the composer.

[ChatPendingForm](../../../src/plugins/hybridflow/conversations/ChatPendingForm.tsx)
shows the [requested form](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/conversation-forms.md)
when the conversation is idle. Its `pendingFormId` selects the assistant record in the
transcript. [ChatForm](../../../src/plugins/hybridflow/conversations/ChatForm.tsx) uses
the shared value editor, including its JSON view, schema validation and presentation options.
The draft stays in the mounted card through a disconnect or a rejected submission. Reopening
the conversation restores the request with its initial value. A reply never enters the
offline queue. A new turn replaces the card.

## Usage and host login

Load usage on request and share results across panels. Each harness can refresh
independently.

When [useChatAuth](../../../src/plugins/hybridflow/conversations/useChatAuth.ts) reports a signed-out
Claude Code CLI, [ChatLoginPanel](../../../src/core/credentials/ChatLoginPanel.tsx) shows a banner
while a Claude Code conversation is visible or while the panel is empty and Claude Code is the
only harness available. The service provides an authorization URL. The user approves it and
pastes the code to the waiting CLI. `loginEnabled` controls endpoint availability. While enabled,
the hook polls every five minutes and keeps the last known status after a failed read.
