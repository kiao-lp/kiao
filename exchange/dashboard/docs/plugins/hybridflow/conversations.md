---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Conversations panel

Part of the [Dashboard solution design](../../README.md).

[ChatPrompt](../../../src/plugins/hybridflow/conversations/ChatPrompt.tsx) hosts the switcher and pinned panes;
[ChatConversationPane](../../../src/plugins/hybridflow/conversations/ChatConversationPane.tsx) owns one transcript
and composer. Contributions are gated by `chatEnabled`; the app-level providers survive
navigation. The panel reads socket, registry and options once and shares them across panes.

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

[ChatSocket](../../../src/plugins/hybridflow/conversations/ChatSocket-ctx.tsx) connects to
`ws[s]://<host>/api/ws/hybridflow-runner` (worker `/ws/hybridflow-runner`) and handles turns,
attachments and controls using the `kiao-worker` wire unions.

[ChatMessageList](../../../src/plugins/hybridflow/conversations/ChatMessageList.tsx) renders text, thinking and tool blocks in produced order. Indexed `output`/`tool_use` updates and full `sync` replay keep that order. Thinking collapses in place; tool chips expose full input. Transcripts without blocks render as flat text and chips.

The transcript keeps recorded messages separate from the live turn. The socket groups output
deltas before publishing them to the matching pane. Turn boundaries and interactive frames publish
immediately. The switcher subscribes to running status, and each composer reads its own draft.

The details at the start of the transcript show the captured agent, execution defaults, IDs
and paths. **Conversation folder (DCMS link)** identifies the folder within DCMS.
**Working directory** shows the resolved absolute path on the worker.
[Conversation details](../../../src/plugins/hybridflow/conversations/ChatConversationDetails.tsx)

Text uses `ConfiguredMarkdown` to render diagram fences and open DCMS links in place.
Worker's `harnesses/prompt/briefing.go` tells turns how these features work.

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

During a running turn, Send emits text-only `between` rather than starting another prompt.
The service feeds the CLI's open stdin at its next tool boundary. Effort, permission
and attachment controls stay disabled while Send and Stop remain available. The transcript
records `role: user`, `between: true` and captions it “said mid-turn” above the affected reply.
If the turn ended before delivery, `no_running_turn` restores the text to the composer.

[ChatPendingForm](../../../src/plugins/hybridflow/conversations/ChatPendingForm.tsx)
shows the [requested form](/docs/solution-design/partitions/conversations/conversation-forms.md)
when the conversation is idle. Its `pendingFormId` selects the assistant record in the
transcript. [ChatForm](../../../src/plugins/hybridflow/conversations/ChatForm.tsx) uses
the shared value editor, including its JSON view, schema validation and presentation options.
The draft stays in the mounted card through a disconnect or a rejected submission. Reopening
the conversation restores the request with its initial value. A reply never enters the
offline queue. A new turn replaces the card.

## Usage and host login

[ChatUsageTab](../../../src/plugins/hybridflow/conversations/ChatUsageTab.tsx) offers a refresh per harness over
[usage gauges](../../../src/plugins/hybridflow/conversations/ChatUsagePanel.tsx). Data loads only on request and is
shared through [ChatUsageProvider](../../../src/plugins/hybridflow/conversations/ChatUsage-ctx.tsx).

When [useChatAuth](../../../src/plugins/hybridflow/conversations/useChatAuth.ts) reports a signed-out
Claude Code CLI, [ChatLoginPanel](../../../src/core/credentials/ChatLoginPanel.tsx) shows a banner
while a Claude Code conversation is visible or while the panel is empty and Claude Code is the
only harness available. The service provides an authorization URL. The user approves it and
pastes the code to the waiting CLI. `loginEnabled` controls endpoint availability. While enabled,
the hook polls every five minutes and keeps the last known status after a failed read.
