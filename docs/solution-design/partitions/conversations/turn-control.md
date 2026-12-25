---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Driving a turn

← [worker wire protocol](../../protocol.md) · assumes [socket frames](socket-frames.md) and [turn replies](turn-replies.md).

## Permissions

This section describes Claude's control protocol; [harness capabilities](harnesses.md#harnesses)
cover the other harnesses.

The CLI is spawned with `--permission-prompt-tool stdio` **in every mode**, which routes each tool
call it would prompt a human about onto the SDK control protocol — a `can_use_tool` request on its
stdout, answered on its stdin. **The flag, not the mode, is what makes manual mode usable**: without
a prompt surface the CLI has nowhere to ask and auto-denies every such call instead. This service is
that surface, and the only one: it relays each ask as a `permission_request` and writes back the
`permission_decision` it receives, echoing the original tool input as `updatedInput` on an allow
because the CLI runs with whatever comes back.

Bypass keeps the same transport. Claude allows tools before asking for approval.
The worker allows any remaining permission requests immediately.

`auto` passes `--permission-mode auto` so Claude Code can review eligible tool calls.
Any requests Claude delegates to the host still travel over the control protocol. Claude Code falls
back to Manual when the model or deployment settings make Auto unavailable for the session.

Permission requests follow these rules:

- **A pending request parks the turn.** In `manual` nothing times it out: it ends by being answered,
  by the turn being stopped, or with the service shutting down. Closing the browser leaves the turn
  running and parked, which is why the server logs the subscriber count with every request it relays:
  a turn parked where nobody can see it is greppable. No *deny* timeout was added on purpose —
  auto-denying a tool call the user never saw is the worse failure, and would fire precisely in the
  case this feature exists to support. `manualLive` is the mode for the other case, and it allows
  rather than denies; see below.
- **Pending requests survive a disconnect** and come back in `sync`, so a tab that reloaded — or a
  different tab entirely — can answer what the previous one left open. They are dropped when the turn
  finishes or is stopped.
- **All modes read stream-json input**. The prompt is a JSON frame and
  the pipe stays open through intermediate `result` events. Input closes after a result and
  current session state `idle`, in either order. Startup `idle` alone cannot finish a turn,
  and `running` or `requires_action` keeps input open for a continuation. The worker sets
  `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` and
  `CLAUDE_CODE_BG_TASKS_REPORT_RUNNING=1` on each process. A CLI that reaches a result without
  reporting state is stopped with terminal `session_state_unavailable` and an explicit failure,
  preserving the CLI's error if it supplied one. Each stdin closure is logged with its cause.
<a id="manual-live"></a>

### Manual Live

`manualLive` is `manual` to the CLI: same `--permission-mode manual`, same
`--permission-prompt-tool stdio`, same relay. The CLI is never told the word — it has never heard of
it. What the mode adds is **this service's own clock**: a request left unanswered past the live delay
is allowed here, exactly as though the button had been clicked, and the `permission_resolved` that
follows is an ordinary one. The delay is `manualLiveCountdownSeconds` in the state directory's `conversations.json`,
10 seconds when missing.

**The service runs the countdown**, including when no browser is connected. A board can
continue unattended under this mode.

A connected client is told the deadline: `permission_request` carries `decideAt`, epoch millis, and
`sync` replays it with the pending card. So every tab counts down to the *same* instant — one that
reconnected mid-count included — shows what is about to happen, and can Deny before it. A client that
renders no countdown at all still gets the mode it asked for; it simply says less about it.

`manual` is the other one, and it is untouched: nothing times a request out, and the turn waits for a
human however long that takes. The paragraph above holds for it in full.

The mode is on the wire, rather than being a checkbox the browser keeps to itself, so that the choice
lives on the conversation like the others and every tab watching the turn treats its cards the same
way. That is also why `sync` carries it.

[Conversation forms](conversation-forms.md) have no deadline. Claude runs with
`AskUserQuestion` disabled. The driver denies any residual call to it.

A control request this service cannot surface (`request_user_dialog`, `elicitation`) is answered
  with an error rather than ignored, which would park the CLI on it.

If Claude reports `Tool permission request failed: AbortError: Stream closed` in an error
`tool_result`, the driver stops the turn and emits `error{cli_error}` followed by
`done{exitCode: -1}`. The transcript retains the tool error, terminal
`permission_channel_closed` and an `endReason` explaining the failed approval channel and how
to retry. Later output from that process is ignored. This is independent of socket subscriptions
and does not convert a human denial or a filesystem error into a turn failure. Settling such a
turn also drops the conversation's session, like a refused resume: the next turn starts a fresh
CLI session. The worker leaves the failed operation for the user to retry explicitly.

<a id="between"></a>

## Between

A **between** is something said into a turn that is *already running*, without starting one.
It lets the user steer the work while keeping the turn's progress and settings.

See [Claude input queue](/operation/worker/docs/conversations.md#claude-input-queue).

The input queue has these constraints.

- **It only exists while a turn does.** A between for a conversation with nothing running is refused
  with `no_running_turn` and never held for the next turn. Queueing it would be a different feature
  wearing the same name: the user typed it about the reply they were watching, and delivering it to
  whatever came next — minutes or days later, possibly with a different model and mode — is not what
  they asked for. The refusal says so and hands the message back, which costs one more click and
  says something true.
- **The pipe is what decides.** A turn is registered until it is swept, and its `isDone` flag is
  only set once the process has actually exited. The CLI's stdin closes once its result and
  idle have both arrived. So the write is the real check, and a between that loses that race is
  refused exactly like one that arrived an hour late. Both are `no_running_turn`.
- **It carries nothing but text.** No model, no effort, no permission mode: those were fixed when
  the turn was spawned and cannot be changed under it. No attachments either, and no attachment or
  image note — the turn has already been told what it was handed, and repeating it inside one
  would be telling the model something it knows. Nothing bounds its length but what bounds a
  prompt's: the 1 MiB frame cap, and the record cut. A cap of its own could only be refused with a
  code about something other than the turn, and this frame has none.

  There is a related consequence worth stating: a between long enough to be cut by
  `normaliseRecord` reaches the model whole and the transcript short. That is already true of a
  prompt, and is the honest trade — what was *said* is what the CLI got.
- **It is written to the CLI first, then recorded, then announced.** The opposite of a prompt's
  ordering, and right for the opposite reason: a prompt's record is written before the spawn so an
  interrupted turn always leaves a dangling user record to close, while a between has no such duty —
  the turn's record is already dangling. What it must not do is tell every tab that something was
  said to the harness when the pipe had in fact closed.
- **It is the user's own message, and the transcript says so.** The record's role is `user`; a
  `between: true` flag says only that it landed inside a turn rather than starting one. A turn's
  records therefore read prompt, betweens, reply. That the reply had begun before the betweens were
  said is unrepresentable — the whole reply is one record — and is deliberately not faked.
- **Every subscriber is told**, by a `between` frame carrying the same text, and `sync` replays the
  whole list. Two tabs watching one turn have to agree about what was said into it, and the tab that
  typed it learns from that frame too rather than from a guess of its own.
- **It is an action on the turn, not a look at it**, so it is held to the same ownership rule as a
  `stop`: a caller who is not the turn's owner is refused with `not_permitted`.

Nothing about a permission mode applies to it. A between is not a tool call and is not asked about;
it is the user talking, which every mode allows.

<a id="withdrawing-bypass"></a>

### Withdrawing bypass

`KIAO_WORKER_HYBRIDFLOW_RUNNER_BYPASS_ENABLED=false` takes `bypassPermissions` off the table for a whole
deployment — the kiao image ships this way, a local or server service does not. Three things
change, and nothing else does:

- `/hybridflow-runner/options` offers two modes instead of three, so the toolbar cannot present a choice that
  would be refused the moment it was used.
- Every place a mode can be **set** refuses it: `400` from `POST`/`PATCH /hybridflow-runner/conversations`,
  `error{bypass_disabled}` on the socket. The socket checks the mode the conversation *stores* as
  well as the one the frame carries, because an omitted field resolves to the stored one — a
  conversation created while bypass was allowed must not go on running unasked turns after it was
  withdrawn. It is refused rather than quietly downgraded: the toolbar displays the mode, and running
  a different one than it shows is the one outcome worse than saying no.
- A request that names no mode, on a conversation that stores none, resolves to `manual` instead of
  `bypassPermissions`.

`claudeArgs` (`internal/hybridflow-runner/harnesses/claude/driver_claude.go`) is the one place `--dangerously-skip-permissions` is
spelled, and it is also what
refuses to spell it: a turn that somehow reached it in bypass mode on such a service is spawned with
the manual flags instead. The gates above mean nothing reaches it; that is what keeps it true of a
path added later.

Conversation and turn policy:

- **The mode belongs to the conversation**, and a `prompt` overriding it for one turn makes that
  override the conversation's new default. An unknown value is refused where it is *set* — `400` from
  `POST`/`PATCH /hybridflow-runner/conversations`, `error{unknown_permission_mode}` on the socket — and never
  guessed at: reading it as either mode would silently give the turn more or less freedom than was
  asked for.
- **A decision is addressed by conversation, not by socket.** Any socket may answer a request —
  subject to the ownership rule below, and not necessarily the one that received it — the outcome
  reaches every subscriber as `permission_resolved`, and a decision for a request that is no longer
  pending is dropped rather than written to the CLI a second time.
- **Acting on a turn is owner-only.** `stop` and `permission_decision` from an authenticated user who
  is not the turn's owner are refused with `error{not_permitted}`. Subscribing and reading stay open —
  visibility is the registry's call — and an empty owner or an empty caller (debug auth mode) permits,
  so a single-user deployment is unaffected.
- **The folder bounds where a turn starts, not what it may touch.** The whole DCMS root is handed to
  the CLI as `--add-dir`, so a turn started in one folder reaches every other without asking — the
  store is one tree and the work crosses it. Nothing is granular here: containment is the permission
  mode and the human answering it, and in `bypassPermissions` no tool call is asked about at all.
- **`--setting-sources` defaults to `user`**, so a `.claude/settings.json` arriving in the content
  store through `git pull` is not loaded. `--print` loads project settings — and runs project hooks —
  with no prompt of any kind, and the working directory is inside a tree the user pulls into.

## Turn lifecycle

[Execution rules](/docs/architecture/hybridflow-execution.md) · [Worker conversation registry](/operation/worker/docs/conversations.md)

A **turn** is one harness execution: one prompt and its reply. It belongs to a conversation, is
identified by a server-minted `turnId`, and it is the only thing the socket streams.

- **One turn per conversation.** A second `prompt` while one runs is refused with
  `conversation_busy`. The running turn keeps its process, transcript record and session.
- **At most `KIAO_WORKER_HYBRIDFLOW_RUNNER_MAX_TURNS` (default 4) turns run at once**, across every
  conversation; one over is refused with `too_many_turns`. `hello.maxConcurrentTurns` reports the cap,
  so a client can say what the limit is rather than only that it was hit.

[Worker persistence, shutdown and lost sessions](/operation/worker/docs/conversations.md#turn-persistence-and-cleanup)
