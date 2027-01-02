---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Socket frames

← [worker wire protocol](/docs/solution-design/protocol.md) · assumes [harnesses](harnesses.md) and [conversations](conversations.md).

## WebSocket: `/ws/hybridflow-runner`

One long-lived socket per browser tab, carrying every conversation that tab is watching. The socket
is not a turn and never owns one: a turn belongs to its **conversation**, and it keeps running, keeps
parking on an unanswered permission request and keeps writing its transcript whether or not anyone is
connected — a socket that dies drops its subscriptions and touches no turn at all. Every frame is a
JSON object discriminated by `type`; its frame class determines whether it carries a
`conversationId`.

**The socket is versioned with Dashboard.** `hello.protocolVersion` must match
the client's version; a mismatch stops reconnection and asks the user to reload.
**Bump it whenever a frame's shape changes**, updating
[`HarnessProtocolVersion`](/operation/worker/internal/hybridflow-runner/turns/engine.go)
and [`HARNESS_PROTOCOL_VERSION`](/reference/kiao-worker/src/harness-types.ts) together.
The same TypeScript module defines `HarnessClientMessage` and `HarnessServerMessage`.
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
[Playing a board](chain-runs.md)

Use the [terminal protocol](/reference/kiao-worker/src/terminal-types.ts) to subscribe
to a terminal, rejoin a shell and send input or resize events. A viewer can open a
shell after a script finishes. Detaching leaves the session running.

`terminal_output` carries base64-encoded bytes in `data`, or null for a state update.
`reset` starts a replay, `skipped` signals that earlier scrollback has expired, and `more`
indicates pending replay data. The worker retains the current 512 KiB segment and its
predecessor. `shell` reports whether the interactive shell is open. An optional `logOnly` message explains why the saved container profile cannot be reused. The session carries `containerProfile` and `profileRevision` for profiled attempts. A control or stream error
returns `terminal_error` with a `message`. Reconnecting clients subscribe again to recover
output and shell state.

## Client → server

A `prompt` starts a turn and subscribes the sending socket. Overrides for effort,
thinking and permission mode become conversation defaults. Attachments and
`responseTokenLimit` apply only to this turn. See [attachment limits](conversations.md#harness-attachments)
and [mode selection](turn-control.md#permissions).

- Send [`between`](turn-control.md#between) for text addressed to the running turn.
  Keep the turn's settings and attachments fixed.
- Ignore `stop` for an unknown or idle conversation. Drop decisions for unknown,
  expired or answered permission requests before they reach the CLI.
- For [`form_reply`](conversation-forms.md), identify the request by the assistant
  turn ID. A dismissal carries no value.

Clients subscribe and unsubscribe with `conversationIds`. For compatibility,
the worker also accepts a single `conversationId` and deduplicates the union.
Other conversation messages require `conversationId`. A `prompt` without oneA
`prompt` without one is dropped with a log line and no answer — every conversation-scoped frame is
routed on that id, so a client that omitted it could not match a refusal to its request anyway.
Unknown `type` values are logged and ignored, and one inbound frame is capped at 1 MiB.

`responseTokenLimit` takes a positive decimal string of at most 22 digits. When present and
non-empty, the worker appends a request to keep all messages to the user within that total for
the turn. The rendered transcript keeps the original prompt and the replies produced by the
harness. Omit the field to send the prompt without a token budget. Bare slash commands preserve
their command text.

When a [chain run](chain-runs.md) advertises `canResumeWithPrompt` in this conversation,
a `prompt` can include `resumeRunId` to use the message as the interrupted or failed AI task's
next turn. A stale run or failed claim returns `resume_failed` to the sending socket.

**The conversation supplies the folder path and the CLI session.**
The `folder` field is relative to the DCMS root, with an empty string for the root.
Before each turn, worker follows symlinks to resolve it to the harness's absolute working
directory. Relative paths in the CLI resolve there. The runner saves the session ID as soon as
the harness announces it, so the next turn can resume the session after an interruption.

When the frame carries `attachments`, the server appends a note with each attachment's
absolute path. A played flow node's images get a note of their own.
[Harness attachments](conversations.md#harness-attachments) ·
[Playing a board](chain-runs.md#playing-a-board)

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

| Frame | Client behavior |
| --- | --- |
| `hello` | Check the version before resubscribing. Initialize the list of running conversations and chain runs. The first offered harness is the default. |
| `chainRun` | Replace the whole run list, oldest first. Show each notice once with its run name. |
| `conversation`, `conversation_deleted` | Update or remove the registry entry in every tab using the same summary as REST. |
| `start`, `session` | Use the effective turn settings. The worker records the native session ID for resume. |
| `output` | Append the delta at its block index. An empty delta can open a thinking block. |
| `tool_use` | Set the complete [reply block](turn-replies.md#blocks) at its index. A later tool result can appear only in the transcript. |
| `permission_request`, `permission_resolved` | Display the request input, which the server may truncate, and any [Manual Live deadline](turn-control.md#manual-live). Clear the card in every subscribed tab on resolution. |
| `between` | Show the user's message separately from the reply blocks, including on other subscribed tabs. |
| `notice` | Replace the previous notice. It is transient and does not settle a turn. |
| `done`, `stopped` | Settle once. A stopped turn discards trailing events and sends no `done`. |
| `sync` | Replace the turn snapshot, including mid-turn messages, permission mode and pending requests. |
| `not_running` | Keep the subscription. The worker holds no turn for this conversation. |
| `error` | A refusal before launch has no turn ID. Handle [refusal codes](turn-replies.md) independently of message wording. |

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
- Keep the proxy idle timeout above the heartbeat interval. Bound writes so a
  stalled tab cannot block a turn. See [the production proxy](/bin/docker/kiao-image/kiao.conf.template).

Protocol 20 adds optional deferred-message commands and queue snapshots; see [Pi execution profiles](pi.md).
