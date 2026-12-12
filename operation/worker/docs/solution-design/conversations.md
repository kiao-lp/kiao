---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Conversations and turns

← [worker](/operation/worker/README.md) · assumes the index and [Endpoints](/operation/worker/docs/solution-design/endpoints.md).

**Conversation registry** (`hybridflow-runner/conversations/conversations.go`, `hybridflow-runner/http/handlers_conversations.go`,
`hybridflow-runner/conversations/trace/turn_trace.go`). One directory per
conversation, holding a small `meta.json` rewritten atomically at each turn boundary, an
append-only `transcript.jsonl` beside it, and a `turns/` directory holding one trace per turn — the
operational half of a turn (how the process was run, its stderr, and on request the raw protocol),
kept out of a transcript that is read as a conversation. Splitting the two is what keeps the write budget flat — a
turn costs one appended line and one metadata rewrite whatever the reply's length, because streaming
is accumulated in memory by the hub and written once. The store knows nothing about running
processes: whether a turn is live is only ever known in memory, it belongs to `turns.Engine`, and the
two are joined at the handler. A conversation id is a path segment, so it is validated by *shape*
(`conv-<millis>-<4 hex>`) before it can reach `filepath.Join`. At startup, any conversation whose
metadata still says a turn was running is settled with an `interrupted` record — the process died
with the service that spawned it, and nothing else would ever close that turn.

**Agent publication.** Creation and forks capture an agent publication and resolve its model,
profile and reasoning defaults. Worker delivers the captured package's instructions, skills and
MCP tools to the selected harness in free conversations and AI tasks.

Conversation creation accepts `task` to add a secondary conversation to an existing task or
`board` to create a draft AI task with the new conversation as primary. Worker records the task
reference in a pending registry entry and publishes it after hybridflow-store accepts the write.
After an interruption, worker removes the unfinished entry and either its link or the task it
created when the store is available.
Manual turns obtain their current task references from hybridflow-store. Playback supplies the
task being executed.

**Forking a conversation** (`POST /hybridflow-runner/conversations/{id}/fork`). A fork copies the
transcript up to `fromMessageId` or the whole transcript when the field is omitted. The copy
captures the latest publication for `agentId`, which defaults to the source agent. A running
source returns `409`. When the selected harness and profile support native branching, worker
marks the copy `forkPending` and supplies the source session on its first turn. The CLI reports a
new session ID for the copy.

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
receives the DCMS root separately through `--add-dir`. Muse receives it as `workspaceRoot`
when it is available. The harness permission mode and the service account's privileges govern
tool access. [Hybridflow concept catalog](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/concepts.md)

**Turn lifecycle** (`hybridflow-runner/turns/engine.go`, `hybridflow-runner/harnesses/driver.go`, `hybridflow-runner/harnesses/claude/driver_claude.go`, `hybridflow-runner/harnesses/codex/driver_codex.go`, `hybridflow-runner/harnesses/muse/driver_muse.go`, `hybridflow-runner/turns/events/routing.go`, `hybridflow-runner/turns/events/connection.go`). A turn is one
CLI process — Claude, Codex, Muse or Pi, whichever harness the conversation is bound to — keyed in
memory by that conversation. `/ws/hybridflow-runner` is one long-lived
socket per browser tab multiplexing every conversation that tab watches, so nothing there may assume
a socket belongs to a turn or that a turn has a socket: a turn keeps running, keeps parking on an
unanswered permission request and keeps writing its transcript with nobody connected, and a socket
that disconnects drops its subscriptions and touches no turn. One turn per conversation — a second
prompt is refused, never a replacement — and at most `KIAO_WORKER_HYBRIDFLOW_RUNNER_MAX_TURNS` (4) across
all of them. A settled turn is retained for 30 min so a `subscribe` arriving just after it ended is
still answerable, then swept by a janitor every 5 min. Sending `done` leaves the turn available
to every subscriber. An interrupted
turn keeps its execution reservation and capacity until its driver has closed its stream, even when
the interruption arrived during spawn. The janitor cannot evict that reservation. Shutdown refuses
new reservations and also stops drivers whose spawn returns after shutdown began.

**Codex process ownership** (`core/process/harness_process_linux.go`). A Linux subreaper owns
each turn's local descendants until they are all reaped, including tools that leave the initial
process group. Cancellation, launcher exit and worker death trigger that cleanup. Work handed to
an independent manager, such as remote systemd, keeps running. Process tests cover cancellation and final-frame ordering.

**Harnesses** (`hybridflow-runner/harnesses/harnesses.go`). A conversation captures its selected
harness and profile. Forking to a different harness starts a new session. Pi execution profiles
are local to the runner.
Claude Code and Codex support automatic review on compatible CLI versions. Claude Code, Muse and Pi
also support manual approvals.
[Harness options](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/harnesses.md) · [Pi profiles](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/pi.md)

**Claude permissions** (`hybridflow-runner/turns/engine.go`, `hybridflow-runner/harnesses/claude/driver_claude.go`).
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
and keeps stdin open for the turn — see [PROTOCOL.md § Permissions](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/turn-control.md) for what that implies about a
parked turn. Acting on a turn (`stop`, `permission_decision`, `question_answer`) is refused for a
user who does not own it; subscribing and reading stay open.

A CLI `result` can precede a background continuation, so it does not close stdin by itself.
The driver closes it once a result and session state `idle` have both arrived, enabling state
events and background-aware state on every process. Missing state support fails the turn with
an update instruction. Writers and closure state belong to the turn; resuming a conversation
creates a new process and pipe. The [continuation regression](../../internal/hybridflow-runner/http/claude_input_test.go)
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
[Disconnect and approval-channel regressions](../../internal/hybridflow-runner/http/claude_permissions_disconnect_test.go)

**Questions** (`hybridflow-runner/turns/engine.go`, `hybridflow-runner/harnesses/claude/driver_claude.go`). `--permission-prompt-tool stdio` is on *every* turn, bypass included,
because a CLI with nowhere to ask does not offer the model `AskUserQuestion` at all. That tool is how
a turn puts a question to the user instead of guessing, and it reaches the browser on its own frame
(`question_request`), structured for a card rather than as raw JSON, and comes back as
`question_answer` — an allow whose `updatedInput` carries the answers keyed by question text. It is
asked in every mode, nothing ever answers it on the user's behalf, and a bypass turn's ordinary tool
calls are unaffected: the CLI allows them before it asks about one. See [PROTOCOL.md § Questions](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/turn-control.md).
