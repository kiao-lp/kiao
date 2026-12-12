---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Conversations panel

Part of the [Dashboard solution design](../../README.md).

[ChatPrompt](../../../../src/plugins/hybridflow/conversations/ChatPrompt.tsx) hosts the switcher and pinned panes;
[ChatConversationPane](../../../../src/plugins/hybridflow/conversations/ChatConversationPane.tsx) owns one transcript
and composer. Contributions are gated by `chatEnabled`; the app-level providers survive
navigation. The panel reads socket, registry and options once and shares them across panes.

The [conversations user guide](/docs/user-manual/hybridflow/conversations.md) covers the board
filter, drafts, agent selection, pinning and forks. The worker resolves the currently linked task
for manual turns and the task being played for playback. When board lookup is unavailable, a
manual turn can use the conversation's creation reference.

## Transport and rendering

[ChatSocket](../../../../src/plugins/hybridflow/conversations/ChatSocket-ctx.tsx) connects to
`ws[s]://<host>/api/ws/hybridflow-runner` (worker `/ws/hybridflow-runner`) and handles turns,
attachments and controls using the `kiao-worker` wire unions.

[ChatMessageList](../../../../src/plugins/hybridflow/conversations/ChatMessageList.tsx) renders text, thinking and tool blocks in produced order. Indexed `output`/`tool_use` updates and full `sync` replay keep that order. Thinking collapses in place; tool chips expose full input. Transcripts without blocks render as flat text and chips.

The transcript keeps recorded messages separate from the live turn. The socket groups output
deltas before publishing them to the matching pane. Turn boundaries and interactive frames publish
immediately. The switcher subscribes to running status, and each composer reads its own draft.

The details at the start of the transcript show the captured agent, execution defaults, IDs
and paths. **Conversation folder (DCMS link)** identifies the folder within DCMS.
**Working directory** shows the resolved absolute path on the worker.
[Conversation details](../../../../src/plugins/hybridflow/conversations/ChatConversationDetails.tsx)

Text uses `ConfiguredMarkdown` to render diagram fences and open DCMS links in place.
Worker's `harnesses/prompt/briefing.go` tells turns how these features work.

Every message carries a copy control that puts its markdown source on the clipboard: a prompt as
it was typed, a reply as its runs of prose in order. Reasoning and tool calls stay out, so what
lands in a markdown file is the text the reader would have selected, with its fences and links
intact. Notices are the service speaking and carry none.

## Permissions, questions and steering

[ChatPermissionRequests](../../../../src/plugins/hybridflow/conversations/ChatPermissionRequests.tsx) shows pending calls:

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

[ChatQuestions](../../../../src/plugins/hybridflow/conversations/ChatQuestions.tsx) renders harness questions separately
from permissions: radios, checkboxes and free text, returning one answer string per question.
Questions appear in every permission mode and have no automatic answer or countdown.
Dismissal sends an empty answer; leaving a card unanswered parks the turn.

## Usage and host login

[ChatUsageTab](../../../../src/plugins/hybridflow/conversations/ChatUsageTab.tsx) offers a refresh per harness over
[usage gauges](../../../../src/plugins/hybridflow/conversations/ChatUsagePanel.tsx). Data loads only on request and is
shared through [ChatUsageProvider](../../../../src/plugins/hybridflow/conversations/ChatUsage-ctx.tsx).

[ChatLoginPanel](../../../../src/core/credentials/ChatLoginPanel.tsx) handles the **server-side** CLI login
when [useChatAuth](../../../../src/plugins/hybridflow/conversations/useChatAuth.ts) reports signed out. The service provides
an authorization URL; the user approves it and pastes the code to the waiting CLI. Signed-in
or unreadable status renders no login panel. `loginEnabled` controls endpoint availability.
While enabled, the hook polls every five minutes and keeps the last known status after a failed read.
