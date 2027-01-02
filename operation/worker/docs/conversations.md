---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Conversations and turns

← [worker](/operation/worker/docs/README.md) · assumes the index and [Endpoints](/operation/worker/docs/endpoints.md).

The [conversation registry](../internal/hybridflow-runner/conversations) separates
[conversation history from execution traces](conversation-folder.md). Splitting the two is what keeps the write budget flat — a
turn costs one appended line and one metadata rewrite whatever the reply's length, because streaming
is accumulated in memory by the hub and written once. The store knows nothing about running
processes: whether a turn is live is only ever known in memory, it belongs to `turns.Engine`, and the
two are joined at the handler. A conversation id is a path segment, so it is validated by *shape*
(`conv-<millis>-<4 hex>`) before it can reach `filepath.Join`. At startup, any conversation whose
metadata still says a turn was running is settled with an `interrupted` record. The new worker
cannot resume monitoring the previous worker's processes.

**Agent publication.** Creation and forks capture an agent publication and resolve its model,
profile and reasoning defaults. Worker delivers the captured package's instructions, skills and
MCP tools to the selected harness in free conversations and AI tasks.

Conversation creation accepts at most one link target. `linkToBoard` takes a board ID or
slug and attaches the conversation directly to that board. The request supplies the folder
and selected defaults. The response records the original board in `board`.
`task` adds a secondary conversation to an existing task. For older clients, the request field
`board` still creates a draft AI task with the new conversation as primary.

Worker keeps the registry entry pending until hybridflow-store accepts the link. After an
interruption, worker removes the unfinished entry and either its link or the task it created
when the store is available. Current links in the store determine board filtering.

Manual turns obtain their current task references from hybridflow-store. Playback supplies the
task being executed.

**Forking a conversation** (`POST /hybridflow-runner/conversations/{id}/fork`). A fork copies the
transcript up to `fromMessageId` or the whole transcript when the field is omitted. The copy
captures the latest publication for `agentId`, which defaults to the source agent. A running
source returns `409`. When the selected harness and profile support native branching, worker
marks the copy `forkPending` and supplies the source session on its first turn. The CLI reports a
new session ID for the copy.

An explicit **`effort`** sets the fork’s reasoning level through the same resolver used at
creation. If omitted, the fork inherits the source effort for the same agent, harness,
profile and model. Otherwise the worker resolves the target’s defaults. The fork stores
the resolved level in its metadata and agent snapshot. The source keeps its own settings.

The optional `task` object supplies `board`, `flowNodeId` and `primary`. The worker persists
the fork's transcript before asking hybridflow-store to attach it to the selected task. If the
write is interrupted, the registry checks the fork's current links on recovery. It publishes a
linked fork and discards an unlinked pending copy. Omitting `task` creates an independent fork.

Cutting the transcript is not cutting the session, so every assistant record carries a
`sessionAnchor` — the uuid the CLI gave that turn's last message — and a fork branching at a point
spawns with `--resume-session-at=<the last anchor it kept>`. The session then stops exactly where the
copied transcript does. A fork from a point with no reply behind it has nothing to anchor to and
takes no session at all: its history is readable and not remembered, which the fork notice says
outright.

**A turn's working directory** (`hybridflow-runner/config/folder.go`). Worker resolves the
conversation folder before each turn and passes the absolute path to the harness. It follows
symlinks, verifies containment within the DCMS root and returns `bad_folder` for a missing
or unusable directory.

The working directory scopes execution and provides the base for relative paths. Claude Code
receives the DCMS root separately through `--add-dir`. The harness permission mode and the
service account's privileges govern
tool access. [Working directory](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md#dossiers-et-chemins)

**Turn lifecycle** ([engine](../internal/hybridflow-runner/turns/engine.go)).
The [turn startup](../internal/hybridflow-runner/turns/start.go) handles prompt inputs and
launches the harness after the engine reserves one job for the conversation.
With [stalled turn recovery](quiet-turns.md)
enabled, the same job can span two attempts. Both share the transcript and execution reservation.
`/ws/hybridflow-runner` is one long-lived
socket per browser tab multiplexing every conversation that tab watches, so nothing there may assume
a socket belongs to a turn or that a turn has a socket: a turn keeps running, keeps parking on an
unanswered permission request and keeps writing its transcript with nobody connected, and a socket
that disconnects drops its subscriptions and touches no turn. One turn per conversation — a second
prompt is refused, never a replacement — and at most `KIAO_WORKER_HYBRIDFLOW_RUNNER_MAX_TURNS` (4) across
all of them. A settled turn is retained for 30 min so a `subscribe` arriving just after it ended is
still answerable, then swept by a janitor every 5 min. Sending `done` leaves the turn available
to every subscriber.

**Reply settlement** and **process release** have separate signals. `Turn.Settled` closes
after the transcript write. `Turn.ProcessDone()` closes when the driver has closed its
event stream and the engine releases the conversation and its execution slot. Until then,
the engine refuses concurrent prompts and the janitor keeps the reservation, even after
a stop during spawn. [Board playback](playing-board.md) uses both signals.

**Harness process ownership.** Every harness requires supervision. The turn drivers for
[Codex](../internal/hybridflow-runner/harnesses/codex/driver_codex.go),
[Pi](../internal/hybridflow-runner/harnesses/pi/pi_rpc.go) and
[Mistral Vibe](../internal/hybridflow-runner/harnesses/vibe/process.go) use the
[Linux supervisor](../internal/core/process/harness_process_linux.go).
[Claude Code](../internal/hybridflow-runner/harnesses/claude/driver_claude.go) launches
its turn process directly. Its driver reports the exit of the process it launched.

The supervisor runs outside the worker's process group. Cancellation or worker death closes
the control pipe and the supervisor stops the launcher. Whenever the launcher exits, the
supervisor stops its remaining descendants, including those that changed process groups.
It confirms cleanup when `wait4` returns `ECHILD`, meaning it has no children left.

**Harnesses** (`hybridflow-runner/harnesses/harnesses.go`). A conversation captures its selected
harness and profile. Forking to a different harness starts a new session. Pi execution profiles
are local to the runner.
Claude Code and Codex support automatic review on compatible CLI versions. Claude Code, Pi and Mistral Vibe
support manual approvals.
If a conversation's harness becomes unavailable, its transcript remains readable. Fork it with
an available harness to continue from the copied transcript in a new native session.
[Harness options](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/harnesses.md) · [Pi profiles](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/pi.md)

**Mistral Vibe** ([driver](../internal/hybridflow-runner/harnesses/vibe/driver.go)).
Each attempt starts one supervised `vibe-acp` process. The worker sends the working directory,
additional DCMS root and MCP bindings over the Agent Client Protocol (ACP) pipe. It stages
the model and provider settings from `config.toml` in a temporary `VIBE_HOME` and keeps
session journals under `<worker state>/vibe/sessions`. The temporary `AGENTS.md` carries
the worker briefing and standing instructions separately from the user message. The driver
disables cloud connector discovery and supplies the MCP servers selected by KIAO.

The selected model, reasoning level and approval mode apply before the prompt. Manual modes use Vibe’s `ask` policy and map
decisions to one-time options. Bypass selects `auto-approve`.

A normal continuation uses `session/resume`. To fork from a reply the driver uses
`session/load` to match the saved assistant message ID with the preceding user entry.
Vibe takes that user ID in `_meta.messageId` and copies through the corresponding turn.
The driver keeps the replay out of the transcript and refuses a missing bookmark.
A setup failure such as a busy session returns `resume_pending` so the worker keeps the
session and fork point for a retry. A missing session still triggers normal recovery.

**Browser sign-in** uses `vibe-app-server` over JSON-RPC. One process handles the device
flow from `setup/oidc-start` to completion or cancellation. The worker saves the native
session in [Credential Store](configuration.md). Only `cli_oidc` from `setup/status`
counts as signed in. **Test connection** and **Refresh** read the account with an ephemeral
`session/start` and `account/read`. The quota cache follows the saved session revision.

**Session renewal** runs on demand. Before a hosted turn, a model catalogue read or a
sign-in check, the [worker](../internal/hybridflow-runner/harnesses/vibe/renewal.go)
checks the access and ID token expiry times. Within Vibe’s 30-second renewal window it
uses the same ephemeral account read. Vibe handles the OIDC exchange and validates the
new tokens. The worker sends no model prompt and keeps no idle refresh timer.

Vibe coordinates refreshes within one home. Workers sharing a vault serialize account
reads with `vibe-refresh.lock` and recheck the saved session after acquiring it. A new
turn can then copy the renewed tokens even if the quota lookup failed. A rotation keeps
the Vibe session ID and identity, so a catalogue read or connection test can still use
its result. A new browser sign-in changes the session ID.

**Model choices** come from `vibe-app-server`’s `config/read` in a private home with
the same provider settings and browser session as an ACP turn. This is the read Vibe
uses for its own model picker. It provides model aliases, labels, available reasoning
levels and defaults from the account catalogue and local configuration. The worker
omits models that require an upgrade or missing provider credentials. It caches the
options for ten minutes per credential revision and configuration. It retries a
failed read or a signed-in catalogue fallback after 30 seconds.

Both Vibe processes select OIDC in `auth_mechanism.json` and use `VIBE_TOKEN_STORE=file`.
The worker keeps the shell’s provider keys and `.env` outside their environment. Vibe opens
its token file with `O_NOFOLLOW` and replaces it on refresh. Hosted turns, account reads
and model catalogue reads therefore use **regular files** in private memory-backed homes.
The worker saves a rotation only if the original session is still current. Configured
local providers can run without a browser session even when Mistral is unreachable.

**Reasoning effort** follows the selected model. The worker checks saved choices before
claiming a task or recording a turn. An unsupported level requires an explicit new choice.
After selecting the model, the driver checks the ACP `thinking` options **before** calling
`session/set_config_option`. Vibe can echo an unsupported value as selected and only report
the provider’s refusal at `session/prompt`.
[Setup and supported actions](/docs/user-manual/quick-guide/vibe-harness.md)

**Claude permissions** are coordinated by the [turn engine](../internal/hybridflow-runner/turns/permissions.go)
and the [Claude driver](../internal/hybridflow-runner/harnesses/claude/driver_claude.go).
`bypassPermissions` spawns the CLI with `--dangerously-skip-permissions`,
unless `KIAO_WORKER_HYBRIDFLOW_RUNNER_BYPASS_ENABLED=false` withdraws the mode, which drops it from
`/hybridflow-runner/options`, refuses it on both conversation endpoints and on the socket (`bypass_disabled`),
and makes `manual` the mode an omitted one resolves to. `manual` adds `--permission-mode manual`,
which makes the CLI ask over the SDK control protocol instead of auto-denying: each ask becomes a
`permission_request` on the socket and the client's answer becomes a `control_response` on the CLI's
stdin. `manualLive` spawns exactly what `manual` spawns and is relayed the same way, with a clock on
it: a card nobody answers before the live delay runs out is allowed **here** (`autoAllow`), and the frame
carries the deadline so a connected tab can count it down and refuse before it. The delay is
`manualLiveCountdownSeconds` in the state directory's `conversations.json`, 10 seconds when missing.
The service runs the countdown even with no browser connected. `auto` uses `--permission-mode auto`
and relays any permission requests Claude sends to the host. Every mode reads stream-json input
and keeps stdin open for the turn — see [Turn permissions](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/turn-control.md) for what that implies about a
parked turn. Only the owner can stop the turn, decide a permission or answer a form.
Other subscribers can still read the conversation.

A CLI `result` can precede a background continuation, so it does not close stdin by itself.
The driver closes it once a result and session state `idle` have both arrived, enabling state
events and background-aware state on every process. Missing state support fails the turn with
an update instruction. Writers and closure state belong to the turn; resuming a conversation
creates a new process and pipe. The [continuation regression](../internal/hybridflow-runner/http/claude_input_test.go)
checks that approvals still work between an intermediate result and the final idle state.

`manualLive` authorizes tools without a witness when no Dashboard is connected. This is the
selected mode's policy, not a fallback from `manual`: disconnecting never changes the mode or
shortens its deadline.

A Claude `tool_result` reporting `Tool permission request failed: AbortError: Stream closed`
means the CLI's approval channel has failed. The driver records that original tool result, reports
an explicit turn failure, stops its process and discards later model output. The settled turn has
exit code `-1`, terminal `permission_channel_closed` and a persistent `endReason` that Dashboard
shows when the conversation is reopened. A new turn can retry through a new CLI process; the
failed operation is never automatically replayed.
[Disconnect and approval-channel regressions](../internal/hybridflow-runner/http/claude_permissions_disconnect_test.go)

The Claude driver translates authentication failures in stream events and CLI diagnostics into
`not_signed_in`. The conversation can resume its session after sign-in. Failed exits without an
explanation point to the turn ID and the private trace. Structured errors that require further
investigation are recorded in the trace independently of raw stream tracing.

## Conversation forms

The [agent briefing](../internal/hybridflow-runner/harnesses/prompt/briefing.go) explains
[the form contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/conversation-forms.md)
on every ordinary turn. The [parser](../internal/hybridflow-runner/boards/conversation_form.go)
reads the final assistant text at successful settlement, before transcript truncation.
The [store](../internal/hybridflow-runner/conversations/forms.go) saves the request on that
record and identifies the open form by turn ID. Historical question records remain readable.

The [reply handler](../internal/hybridflow-runner/turns/forms.go) checks the owner, ID and
stored schema. Appending a new prompt consumes the pending ID under the conversation lock.
A linked task waits in its conversation until the next turn. The
[runner](../internal/hybridflow-runner/playback/chain_runner.go) checks the interrupted
task and chat again before resuming. After a worker restart it can start a run at that same
task. The previous run's in-memory history is gone.

Tool permissions use the running harness. Claude's native question tool is disabled,
Mistral Vibe declines native input requests, and the Pi bridge handles permissions.

## Claude input queue

**The mechanism is the CLI's own command queue, and it is why this is possible at all.** The CLI's
stdin stays open for the whole turn — it is the pipe permission answers travel back on — and a
`{"type":"user","message":{…}}` frame written to it *mid-turn* is queued by the CLI. It can
fold that message into the completion already in flight at a tool boundary, or run a queued
follow-up completion within the same process. The worker retains
one turn, one `start` and one transcript record for the reply, even if the CLI emits several
`result` frames. The session's final `idle` is the completion boundary.

## Turn persistence and cleanup

- **A turn costs two transcript writes**, whatever the reply's length — plus one per `between`:
  the user's record before anything is spawned, then the whole reply and its tool calls as one
  record when it settles. Streaming never touches the disk. The first of those is written *before*
  the spawn on purpose — the record exists before the process that could be interrupted does, so an
  interrupted turn always leaves a dangling user record for the next startup to close. A between's
  record is written after its text has reached the CLI, which is the opposite ordering and right for
  the opposite reason: the turn's record is already dangling, and what a between must not do is tell
  every tab something was said to the harness when the pipe had in fact closed.
- **A settled turn lingers 30 minutes** in the registry and a janitor sweeps it every 5 minutes.
  Delivering `done` leaves it available to every subscriber, including a `subscribe` arriving
  just after the turn ends.
- **An accepted stop takes precedence** even if the driver exits with code zero. For an
  immediate stop, the engine marks the turn superseded before stopping the driver and
  records the interruption itself. For a deferred stop, the engine records the interruption
  when the driver reports its final event. The `stopped` frame precedes the registry update.
- **Shutdown refuses new reservations** and stops every running CLI process, including
  drivers whose spawn returns after shutdown begins. The next startup closes each
  conversation still marked running with an empty `interrupted` assistant record.
- **A `--resume` the CLI refuses is a lost session** — the one failure that changes the conversation
  rather than merely recording it. A non-zero exit with no `system` event ever emitted clears the
  stored session id, sets `sessionLost`, and appends a `notice` record saying the history above is now
  reading material rather than context. It is a diagnosis of the CLI's own exit, so it is only ever
  read from one: a turn *we* ended — a stop, a failed spawn — has the same shape and is never a lost
  session.
