---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Socket frames

← [worker wire protocol](../../protocol.md) · assumes [harnesses](harnesses.md) and [conversations](conversations.md).

## WebSocket: `/ws/hybridflow-runner`

One long-lived socket per browser tab, carrying every conversation that tab is watching. The socket
is not a turn and never owns one: a turn belongs to its **conversation**, and it keeps running, keeps
parking on an unanswered permission request and keeps writing its transcript whether or not anyone is
connected — a socket that dies drops its subscriptions and touches no turn at all. Every frame is a
JSON object discriminated by `type`; its frame class determines whether it carries a
`conversationId`.

**The socket is versioned with Dashboard.** `hello.protocolVersion` (currently `29`) must match
the client's version; a mismatch stops reconnection and asks the user to reload.
**Bump it whenever a frame's shape changes**, in `HarnessProtocolVersion`
(`internal/hybridflow-runner/turns/engine.go`) and `HARNESS_PROTOCOL_VERSION`
(`reference/kiao-worker/src/harness-types.ts`) together.
The HTTP compatibility rule applies to REST endpoints.
`kiao-mcp` and `WorkerClient` use REST; MCP callbacks carry a token minted for the turn.

**The path is `/ws/hybridflow-runner`**. Compatibility aliases `/ws/harness` and `/ws/claude`
reach the same hub and send the same `hello`; they also require a matching protocol version.

## Frame classes

The frame class determines who receives a frame.

| Class | Carries | Delivered to |
|---|---|---|
| **socket-scoped** | no `conversationId` | the one socket, unprompted |
| **registry-scoped** | `conversationId`, no `turnId` | **every** open socket, subscribed or not |
| **service-scoped** | no `conversationId` | **every** open socket |
| **browser assistance** | `conversationId`, `turnId`, `browserShareId`, `requestId` | only the socket that submitted the shared prompt |
| **terminal-scoped** | `terminalId` | the socket watching or acting on that terminal |
| **conversation-scoped** | `conversationId`, usually `turnId` | only the sockets subscribed to that conversation |

`hello` establishes the socket. `conversation` and `conversation_deleted` update the conversation
registry. The service broadcasts `chainRun` for board playback and `terminal_session` when a
terminal is created or its metadata changes. `terminal_deleted` carries the ID of a deleted terminal in `terminalId`.

A client **routes on `conversationId` and fences on `turnId`**: a frame carrying a turn id other than
the one it is rendering is a straggler from a turn that has ended, and appending it would write one
turn's output into another's bubble.

The registry class exists because a conversation list has to stay live in a tab that is looking at
something else, which is the one thing a subscription-scoped fan-out cannot do. And subscribers live
on the hub keyed by conversation, never on a turn: a turn is one CLI process, so a subscriber set
living there would be lost at every turn boundary, and there would be nowhere at all to record
interest in a conversation with no turn running — which is the normal state of the one the user is
looking at.

## Browser assistance

`hello.browserSharing` signals a local **Dashboard MCP** entrypoint. Dashboard sends a fresh
`browserShareId` on one manual `prompt` from the selected conversation. The worker checks
the host profile and MCP availability, then supplies `kiao-dashboard` for that turn. A refusal
uses `browser_unavailable`. A form answer, board run or later prompt supplies no implicit grant.

1. **Request one step.** The MCP server posts a `BrowserAction` to
   `/hybridflow-runner/browser`. Only the live callback token identifies the conversation and turn.
   The worker sends `browser_request` with the action in `command` and a fresh request ID.
2. **Check the target.** `observe` returns visible control descriptions and ephemeral IDs.
   `point`, `click` and `type` require a current ID. `explain` and `waitForUser` require a message.
   Dashboard checks the control again before applying an approved click or text replacement.
   Mark sensitive subtrees with `data-browser-private`. Keep values and document bodies out of observations.
3. **Settle once.** The same socket returns `browser_reply` with all four IDs and one string
   field, `result` or `error`. Dashboard expires a step after 45 seconds. The worker allows
   50 seconds and sends `browser_cancel` if the HTTP call expires or is cancelled.
4. **Revoke.** `browser_revoke` identifies the conversation and share even before `start`.
   Closing the tab or settling the turn also ends the grant. Never broadcast, persist, queue
   or replay these frames. A disconnected tab leaves the turn running.

## Terminals

`terminal_session` carries a `session` from the terminal registry. `created: true` identifies
a new session. The browser can recover the registry with the terminal list endpoint.
[Playing a board](../hybridflow/chain-runs.md)

| Client frame | Fields | Behavior |
| --- | --- | --- |
| `terminal_subscribe` | `terminalId` | Select the terminal to replay and follow on this socket. |
| `terminal_unsubscribe` | `terminalId` | Detach the viewer. |
| `terminal_shell` | `terminalId`, `cols`, `rows` | Open or rejoin a shell in a standalone terminal or after script completion. |
| `terminal_input` | `terminalId`, `data` | Send input text to the open shell. |
| `terminal_resize` | `terminalId`, `cols`, `rows` | Set the shell's PTY dimensions. |

`terminal_output` carries base64-encoded bytes in `data`, or null for a state update.
`reset` starts a replay, `skipped` signals that earlier scrollback has expired, and `more`
indicates pending replay data. The worker retains the current 512 KiB segment and its
predecessor. `shell` reports whether the interactive shell is open. An optional `logOnly` message explains why the saved container profile cannot be reused. The session carries `containerProfile` and `profileRevision` for profiled attempts. A control or stream error
returns `terminal_error` with a `message`. Reconnecting clients subscribe again to recover
output and shell state.

## Client → server

| `type` | Fields | Meaning |
|---|---|---|
| `subscribe` | `conversationIds` (or `conversationId`) | Register interest. Additive, idempotent, and legal for a conversation with no turn running. Each id is answered — to this socket alone — with a `sync` or a `not_running`. Re-sending it is how a client forces a resync after a reconnect. |
| `unsubscribe` | `conversationIds` (or `conversationId`) | Stop receiving those conversations' frames. Their turns keep running. |
| `prompt` | `conversationId`, `prompt`, `effort?`, `thinking?`, `permissionMode?`, `attachments?`, `responseTokenLimit?`, `resumeRunId?`, `browserShareId?` | Start a turn and subscribe this socket to the conversation. `effort`, `thinking` and `permissionMode` override the conversation's defaults and become its new defaults. `thinking: false` disables extended thinking (`CLAUDE_CODE_DISABLE_THINKING=1`). The permission modes are `manual`, `manualLive`, `auto` and `bypassPermissions`. The service refuses a mode it does not support. A prompt while a turn is running is refused with `conversation_busy`. `attachments` carries up to ten existing ids from `POST /hybridflow-runner/attachments` in the order the user attached them. Missing attachments cause `bad_attachment`. Attachments and `responseTokenLimit` apply to this prompt only. |
| `between` | `conversationId`, `text` | Say something into the turn that is **already running**, without starting one. The text is written to the CLI's open stdin, which enqueues it and folds it into that turn at its next tool boundary; the model reads it there and carries on. No settings ride along — the turn's were fixed when it began — and no attachments. Refused with `no_running_turn` when there is no live turn to fold it into, or when its pipe has already closed; refused with `not_permitted` when the caller does not own the turn. Its length is bounded by the same two things a prompt's is — the 1 MiB frame cap, and the record cut — and by nothing of its own. An empty one is dropped in silence. Every subscriber gets a `between` frame carrying the same text. See [Between](turn-control.md#between). |
| `stop` | `conversationId` | Kill the conversation's running turn. An unknown or idle conversation is a no-op. |
| `permission_decision` | `conversationId`, `requestId`, `behavior`, `message?` | Answer a `permission_request`. `behavior` is `allow` or `deny`; `message` is the reason the model is told on a deny. Anything unanswerable — a second answer to the same `requestId`, an unknown request, a turn that has since ended — is dropped without reaching the CLI. |
| `form_reply` | `conversationId`, `requestId`, `status`, `value?` | Answer the [pending form](conversation-forms.md). Use the assistant turn ID as `requestId`. Send `submitted` with the JSON value or `dismissed` without one. A refusal can report `form_reply_failed`. |

`subscribe` and `unsubscribe` read **both** id fields and act on the de-duplicated union, so a client
batching a single id has nothing to think about; the others read `conversationId` alone. A
`prompt` without one is dropped with a log line and no answer — every conversation-scoped frame is
routed on that id, so a client that omitted it could not match a refusal to its request anyway.
Unknown `type` values are logged and ignored, and one inbound frame is capped at 1 MiB.

`responseTokenLimit` takes a positive decimal string of at most 22 digits. When present and
non-empty, the worker appends a request to keep all messages to the user within that total for
the turn. The rendered transcript keeps the original prompt and the replies produced by the
harness. Omit the field to send the prompt without a token budget. Bare slash commands preserve
their command text.

A `prompt` can include `resumeRunId` to reclaim a suspended board run in this conversation and
use the message as the interrupted task's next turn. A stale run or failed claim returns
`resume_failed` to the sending socket.

**The conversation supplies the folder path and the CLI session.**
The `folder` field is relative to the DCMS root, with an empty string for the root.
Before each turn, worker follows symlinks to resolve it to the harness's absolute working
directory. Relative paths in the CLI resolve there. The runner saves the session ID as soon as
the harness announces it, so the next turn can resume the session after an interruption.

When the frame carries `attachments`, the server appends a note with each attachment's
absolute path. A played flow node's images get a note of their own.
[Harness attachments](conversations.md#harness-attachments) ·
[Playing a board](../hybridflow/chain-runs.md#playing-a-board)

**What the reply is rendered by is `--append-system-prompt`, not the prompt.** Dashboard renders a
reply with the same markdown renderer it renders the store's documents with, and two of its
capabilities are unusable unless the model knows it has them: a fenced `mermaid`, `plantuml`,
`archdia`, `graph` or `svg` block is *drawn*, and a Markdown destination written as a DCMS link,
such as `/units/abc/cadre.md`, opens its document in Dashboard. The briefing that says so
(`internal/hybridflow-runner/harnesses/prompt/briefing.go`) is appended to the system prompt because it is a property of the surface,
identical on every turn: putting it in the prompt would repeat it per message and leave it in the
transcript the user reads back. It is anchored to this deployment's DCMS root, so an absolute path
the turn has just read can be turned into a DCMS link.

## Server → client

A task refusal can include its error `code` on the `chainRun` notice. A recoverable publication
failure also carries `package` on the notice and on the conversation's `error` frame. Its
`agentId` and `commit` identify the publication for preparation and `label` names it for display.

| `type` | Scope | Fields | Meaning |
|---|---|---|---|
| `hello` | socket | `protocolVersion`, `socketId`, `runningConversations`, `maxConcurrentTurns`, `harnesses`, `chainRuns` | Sent once, unprompted, on connect — so a client that has just reconnected knows what is still running, and whether this service speaks its protocol at all, before it asks anything. `runningConversations` is sorted, so a client and a test can compare it. `harnesses` is every harness this deployment offers, **the first being the default** — the names alone, because whether there is a choice to draw is part of what a tab needs before it draws anything, while *what each one offers* is the heavier answer at `GET /hybridflow-runner/options`. `chainRuns` is every chain run the service knows right now, for the same reason: a tab has to know before it draws one. |
| `chainRun` | service | `runs`, `notice?` | A chain run changed — a flow node started, a chat being shortened, a wait between two tries, a flow node held until a usage limit lifts, a run that ended. `runs` is always the **whole** list, oldest first, rather than the run that moved: a client merging deltas would be a second place the truth lived. `notice` is a line one run decided is worth saying (`level`, `text`, `at`, `chainRun`): a chain that ended, a flow node tried again at twenty past, a folder that does not match. `chainRun` is the name of the run that decided it — several speak at once, and an unattributed line names none of them. It is sent once, to every socket, at the moment the run decided it, and a client shows it as it comes rather than working one out for itself. |
| `conversation` | registry | `conversationId`, `conversation` | A conversation was created, renamed, archived, started or settled. `conversation` is the same `HarnessConversationDto` a REST read returns, so a client never reconciles two views of one conversation. |
| `conversation_deleted` | registry | `conversationId` | It is gone; drop it from the list. |
| `start` | conversation | `model`, `effort`, `thinking`, `permissionMode`, `harness`, `folder`, `startedAt` | The CLI process started. The frame carries its effective settings and the conversation folder (`folder`) relative to the DCMS root. `startedAt` is epoch millis. |
| `session` | conversation | `sessionId` | The CLI reported its session id. It is recorded server-side; a client needs it only to display. |
| `output` | conversation | `index`, `kind`, `data` | An incremental **delta** of the turn's block at `index`, not its full text. Append blindly. `kind` is `text` or `thinking`, so a client can create the block on first sight; the delta may be empty, which is how a block with nothing to show (redacted thinking) still opens. |
| `tool_use` | conversation | `index`, `name`, `input`, `detail`, `toolUseId?`, `result?`, `isError?`, `exitCode?` | The turn's block at `index` is this tool call. `input` is a summary — JSON-encoded, truncated to 80 chars with an ellipsis — and `detail` the whole input as indented JSON, cut at 4000 characters. `result` is what the call returned, cut at 8192, and travels with the call when the outcome arrived with it; a result that arrives later is filed on the transcript's copy alone. |
| `subagent` | conversation | `index`, `kind`, `text`, `subagent?` | The turn's block at `index` is this delegation: work the turn handed to a subagent. `text` is the parent's summary line, and `subagent` is what the child thought and did — the metadata (`subagentId`, `childSessionId`, `role`, `objective`, `status`, `result`, `durationMs`, `truncated`) and the child's own `blocks`, in the order it produced them, with its nested delegations the same way. It arrives whole, like a tool call: set it at its index rather than appending. |
| `background` | conversation | `tasks` | The turn's background work, whole: every workflow, delegation and backgrounded tool call it has handed off, in first-sight order, finished ones kept — with a workflow's folded children beneath it. Replace, do not append. See [Background work](turn-replies.md#background-work). |
| `permission_request` | conversation | `requestId`, `toolName`, `displayName?`, `description?`, `input?`, `toolUseId?`, `decideAt?` | The turn is parked until this is answered. `input` is the tool's whole input as indented JSON, cut at 4000 characters on a rune boundary — long enough to decide on, unlike the 80-char `tool_use` summary. `decideAt` is epoch millis and `manualLive` only: the moment this service will allow the call itself. |
| `permission_resolved` | conversation | `requestId`, `outcome` | The request left the pending set: `allow`, `deny`, or `cancelled` when the CLI withdrew it. Every subscriber gets it, so a second tab showing the same card settles too. |
| `between` | conversation | `text` | Something was said into this turn while it ran. Sent to every subscriber, so a tab that did not type it shows it too. It is not a block and never appears in `blocks`: the blocks are the turn's own account of itself, and this is the user interrupting it. |
| `notice` | conversation | `text` | A line the turn's driver wants shown while it works — a silence naming itself, a wait worth knowing about. Ephemeral: never written to the transcript, never ending the turn, and each one supersedes the last. |
| `done` | conversation | `exitCode` | The process exited. Never sent for a turn that was stopped — that one settles on `stopped`. |
| `stopped` | conversation | — | Acknowledges `stop`, and is that turn's last word: whatever its stream was still draining is dropped behind it. |
| `sync` | conversation, to the asking socket | `turnId`, `running`, `userText`, `betweens`, `blocks`, `permissionMode`, `harness`, `pendingPermissions`, `background`, `sessionId?`, `startedAt`, `finishedAt?`, `exitCode?` | The whole state of the conversation's current or last held turn, in answer to `subscribe`. `blocks` is that turn's **full** block list — replace, do not append; so is `betweens`, everything said into it since it started, in order; so is `background`, the turn's whole background roster. `permissionMode` repeats what `start` carried, because it is how the replayed `pendingPermissions` are to be treated and the conversation record does not learn it until the turn settles. |
| `not_running` | conversation, to the asking socket | — | Subscribed, but no turn is held for this conversation. The normal state of an idle one. |
| `error` | conversation | `code`, `message` | A turn was refused or failed. `turnId` is present only when there was a turn to pin it to — a prompt refused before anything is spawned carries none. |

`sync` and `not_running` go to the socket that asked and to no other: they are replays of state
rather than events, and broadcasting one would rewrite the other tabs' view of a turn they are
already following correctly. `pendingPermissions` carries each original `permission_request`.
Read completed messages and pending forms from `GET /hybridflow-runner/conversations/{id}`.

## Flows

```
connect          →  hello (protocolVersion, runningConversations)
subscribe[a,b]   →  sync{a}  /  not_running{b}
prompt{a}        →  conversation{a}  →  start{a,t1}  →  session{a,t1}
                                      →  output{a,t1}* / tool_use{a,t1}*
                                      →  done{a,t1}  →  conversation{a}
prompt{b}        →  start{b,t2} → …                    (interleaved on the same socket)
prompt{a} again  →  error{a, conversation_busy}        (a turn never replaces a turn)
between{a}       →  between{a,t1}                          (into the turn, no new one)
between{a} idle  →  error{a, no_running_turn}                (nothing is queued for later)
stop{a}          →  stopped{a,t1}  →  conversation{a}
unsubscribe[b]   →  —                                  (b's turn keeps running)
socket dies      →  —                                  (every turn keeps running)
reconnect        →  hello  →  subscribe[a,b]  →  sync{a} / sync{b}

prompt (folder gone)       →  error{code:'bad_folder'}                 (nothing spawned)
permission_request{a,t1}   →  permission_decision{a}  →  permission_resolved{a,t1}  (manual only)
done{a,t1} → read pending form → form_reply{a,requestId:t1} → start{a,t2}
```

Two orderings in there are contractual. The registry frame that marks a conversation busy goes out
**before** `start` and the one that marks it idle **after** `done` / `stopped`: the turn's own frame
settles the bubble, the registry frame settles the list. And the turn's transcript record is written
before `done` or `stopped` reaches the client, because that frame is what sends a client back to REST
for the transcript — a read that raced the write would show a turn with no reply.

`output` deltas are computed against the text of the block they address, so a client appends them
blindly. After a `sync` it holds the whole block list and must replace rather than append, which is
also what repairs a socket that missed frames: the fix is replacement, not replay.

## Subscriptions

A subscription is interest in a **conversation**, and it is the only thing a socket owns. It is
additive and repeatable, it survives every turn boundary, and it is legal — normal, in fact — for a
conversation in which nothing is running.

- **Subscribing never takes a turn away from anyone.** Several sockets may watch one conversation and
  each gets every frame; nothing is consumed by the first to arrive.
- **`prompt` subscribes**, so a client cannot miss its own reply by forgetting to ask for it first.
- **`unsubscribe` drops the interest, never the work**, and so does a socket that dies: it releases
  its subscriptions and touches no turn at all.
- **Registry frames ignore subscriptions entirely** — that is the whole point of the class.
- **A settled turn still answers a `subscribe`** for as long as it is held (30 minutes). That is what
  closes the gap between a client's REST read and its subscribe: a turn that finished in between is
  still reported, with `running: false` and its exit code, instead of vanishing.
- **The socket is heartbeated.** The server pings every 30 s and drops one that has not answered
  within 75 s; browsers answer pongs on their own, so a client has nothing to implement. nginx cuts
  an idle socket at 3600 s (`bin/docker/kiao-image/kiao.conf.template`), far above the ping interval, so the heartbeat —
  not the proxy — is what decides an idle tab is still there. Each write carries a 10 s deadline, so a
  wedged browser is dropped rather than parking the turn that was writing to it.

Protocol 20 adds optional deferred-message commands and queue snapshots; see [Pi execution profiles](pi.md).
