---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Playing a board

← [worker](/operation/worker/README.md) · assumes [Conversations and turns](/operation/worker/docs/solution-design/conversations.md).

**Playing a board** is owned by `hybridflow-runner/playback`. A board is rows in the
hybridflow-store, reached through `boards.BoardStore`; a **chain run** plays one of its
flow nodes and then whatever that flow node names after it, filing the agent's answer under
each flow node and marking it. The worker owns the loop, so it continues with no browser connected.

## Playback responsibilities

All files below belong to `internal/hybridflow-runner/playback/`. They share the runner's
dependencies and state within one package, keeping transitions and the lock protocol private.

| File | Owns |
| --- | --- |
| `chain_runner.go` | Dependencies, run registry, Play/Stop/Resume/Restart/Forget and conversation lifecycle callbacks. |
| `chain_state.go` | Shared `ChainRun` state, snapshots, wake signal, notifications and state transitions. |
| `chain_run.go` | One execution's context and completion channel, the loop cursor, retry budget, visited flow nodes and dispatch by flow node type. |
| `chain_successor.go` | Fresh successor selection, post-success compaction and conversation handover. |
| `chain_ai.go` | Agent and input preparation, AI attempts, blocked-conversation recovery and common result handling. |
| `chain_automatic.go` | Scheduler waits and machine shutdown. |
| `chain_bitbucket.go` | Cancellable Bitbucket status waits inside the automatic flow node claim. |
| `chain_system_script.go` | Supervised shell execution, timeouts, cancellation and exit-code routing. |
| `chain_parallel_gateway.go` | Parallel gateway synchronization, atomic claims and independent branch runs. |
| `chain_exclusive_gateway.go` | Exclusive joins and ordered CEL route selection. |
| `chain_claim.go` | Local flow node reservations and exclusive arrivals waiting for a claim. |
| `chain_retry.go` | Retry limits, quota reset selection, wait state and prompt mode after a wait. |
| `chain_conversations.go` | Turn submission/attachment and settlement through `TurnExecutor`, transcript reads, conversation creation/forks and compaction. |
| `chain_boards.go` | Board reads and writes, stale-claim recovery, status marks and output contracts. |
| `chain_agents.go`, `chain_run_log.go` | Agent/runner resolution and refusal rules; durable run logs. |

The loop handles five results explicitly: `RoundOn` records the completed flow node and prepares
its successor; `roundAgain` waits within the retry budget; `roundSuspend` preserves the
flow node and chat for Resume; `roundStop` releases the claim and ends; `roundPowerOff` ends and
requests shutdown. AI attempts and blocked forks share fault interpretation, structured
output validation and completion marks. Interruption takes precedence over fault and
output interpretation.

`ChainRunner.Mu` protects the registry and mutable `ChainRun` state. Each loop alone owns
its cursor, prompt mode, retry count and visited set. `startLocked` captures a `runExecution`
under that lock, including its own `Done` channel. Resume and Restart wait for the previous
execution outside the lock, then recheck registry membership, state and execution identity
before activating the run. A terminal snapshot can therefore be published while the old
loop finishes its notifications, without allowing a new loop to reuse its state yet.

The wake signal has its own mutex; code acquiring both takes the runner lock first.
Stop wakes waits, cancels scripts and lets a running turn settle. Abandon cancels the execution and waits
for it to leave. Board I/O and turn execution run outside the runner lock. `BoardStore`
owns atomic claims and flow node updates; only snapshot bookkeeping takes the runner lock
after a write. Run-log completion is persisted under the runner lock before `ended` is
visible to readers. Harness execution remains behind `TurnExecutor`, and the upstream
client and spool remain in `boards`.

## Flow node execution

An AI task starts an agent turn. A person completes a Human task through **Work** in Dashboard.
A Shutdown ends the run and powers off the runner machine. A Scheduler waits for its duration
or scheduled time before the run advances. The runner records each result on its flow node.

An AI task turn receives instructions for choosing its status with one fenced `task-status`
block in the final assistant reply. The block contains `done`, `blocked` or `error`. When absent,
completion defaults to `done`. The runner uses the active run claim to record the status. Only
`done` validates structured output, saves workflow values and allows the chain to advance.
Malformed or duplicate blocks yield `error`. Interruptions and detected harness faults take
precedence over a reply's directive.

A parallel gateway ends an early arrival's run and leaves the flow node available. Once all
incoming branches have completed, the last arrival claims the parallel gateway atomically and
starts an independent run for each runnable automatic branch. It marks Human successors as to do.
[Hybridflow concept catalog](/docs/architecture/data/hybridflow-concept-catalog.md)

A limiter completes in one write to the live store. The store selects the successor and
consumes a pass against the current flow node revision. The runner carries on in the same run
using the successor returned by the store.

An exclusive gateway advances once per predecessor completion. With one linked successor and an
empty route list, it follows that link. With routes, it evaluates them against the arriving
predecessor's output and the workflow and board values. The run carries each activation's output
through its successors. An automatic flow node held by another run queues the exclusive gateway's
arrival until it becomes available.

Several named runs can progress on different flow nodes at the same time. A flow node has one owner at a time.
A direct Play on a held flow node is refused. An ordinary chain reaching a held flow node ends there.
A run **stays in the
list once it has ended**, saying so and saying why, until it is restarted or forgotten — that is what
the chain runs panel offers a Restart on. The list reaches every open socket as a `chainRun` frame, and
`hello` carries it, so a tab that connects mid-run draws the board correctly without polling.
`GET /hybridflow-runner/chain-runs` returns the run list. Use `play` to start a run and send the run
ID to `stop`, `resume`, `restart` and `forget`.

The run reads the board afresh at every step and finds its flow node by id. Waiting events
forward the input they received when they started.

A System Script starts after a live store claim. The worker's process supervisor runs the
saved shell source in the DCMS root. The supervisor reaps descendants when the script exits.
Stop and the configured timeout cancel the entire process tree. An interruption or error requires
an explicit play of the script card before the worker attempts it again. The claim taken for an
arrival enforces the same rule.

After the claim, the worker resolves the card's `environment` templates with the node context
and a snapshot of the current Credential Store. Only this field resolves
`{{credential.ID.field}}` references. A `PROJECT.NAME` ID resolves in the scope declared by
the DCMS root's `.kiao-credentials.json`. The worker passes the resulting strings through the
process environment. Resolution errors stop the attempt before launch and identify the missing
reference without its value.

The worker matches the exit code against the routes captured at claim time and checks that
the selected link still exists before continuing. The selected successor receives the JSON
exit code. The worker saves each script result with up to 16 KiB of each output stream under
`chain-runs/<run-id>/run.jsonl`, with verbatim occurrences of injected secrets masked. Dashboard
and the MCP tool `run_script_logs` read the entries through
`GET /hybridflow-runner/chain-runs/{id}/script-logs`.

Each claimed script attempt also creates a worker-owned **terminal**. Its identity, result
and recent output live under `terminals/<id>/` in the worker state directory. Each stream
holds back a possible credential prefix until a match can be masked or ruled out. The terminal
receives those masked bytes before the per-stream run log applies its size limit.

A terminal subscription replays retained output and then follows new bytes by offset. After
the script settles, an explicit continuation starts a supervised interactive `/bin/sh` with
a controlling PTY in the DCMS root. Environment overrides and the exit-code route belong to
the original invocation. The shell survives a viewer disconnect. Worker restart preserves
the transcript and marks any unfinished script attempt interrupted. [Socket frames](../../PROTOCOL/socket-frames.md)

A reply is read *before* it is filed (`hybridflow-runner/harnesses/faults/chain_run_fault.go`), because the CLI writes an API error where the
answer would go and ends the turn normally — filed as an answer, that sentence would mark a flow
node done by the one thing saying it was not. An error that passes (overloaded, a connection that
dropped) is waited out for 20 minutes and sent again, up to three times; the rest mark the flow node
and stop the run.

**A usage limit is a clock rather than a failure**, and is the one error waited out on its own
terms.
Its notice says when it lifts — `Claude AI usage limit reached|1750000000`, `resets 7:10pm
(Europe/Paris)`, Muse's `resets at 2026-10-23T09:59:32Z`, a `429`'s `retry-after` — so the run reads that moment and holds the flow node
until it, plus a minute; the twenty-minute wait would spend all four tries inside the first hour of
a five-hour window. The flow node is marked `waiting-refresh` in the document and the run reports
itself `refreshing`, because hours of `running` is a spinner over a card nothing is happening to.
What goes in when the limit lifts is **not the flow node again** but `You have been interrupted,
please resume cleanly`: the turn that met the limit had usually been working, its conversation still
holds all of it, and the answer to that word is filed under the flow node as the play's one answer.

Reset notices are stored as absolute timestamps and displayed in the browser's locale and timezone,
with the weekday, date and time on cards, usage gauges and conversation notices. When no notice
gives a reset, the run reads the harness account's quota and waits for the last exhausted window
to reopen. Expired observations are ignored;
near-full windows are only a fallback when none reports exhaustion. Monthly windows are supported
within a 32-day sanity bound. If no reset can be determined, the run waits twenty minutes.

**A flow node's images travel with it** (`hybridflow-runner/boards/flow_node_images.go`). A body is markdown, so a
picture in one is a file of the store it links — a screenshot pasted into the flow node, an image
dragged in from the tree — and the prompt is text on a pipe, so the run appends a note giving each
file's absolute path, the way an attachment is named. The links are read from the DCMS root rather
than against the one the turn runs in, and nothing is copied: the file is named where the
store really keeps it, because the turn is working in that store. A link that resolves to nothing is
said out loud and does not stop the play — unlike a missing attachment, which refuses the turn.

Stopping the *turn* from its chat stops the run and **keeps** it: interrupting a turn is the plainest
way of saying the run is not going as it should, and the next message said in that chat is offered as
the way to pick the whole chain back up (`resume`, which attaches to the turn that message starts).
The board's own Stop is the other one: the turn under way finishes and is filed like any other, and
nothing after it is started.

**Every harness reports its consumption on the AI flow node.** Turn settlement queues one usage
report, including failed or interrupted turns with observed usage, independently of the play loop.
No reported usage means unknown; an unpriced report stays unpriced. Input and output are full
totals: cache reads/writes are included in input, and reasoning is included in output.

The [board spool](/docs/solution-design/partitions/hybridflow/interactions.md) confirms a
queued write only after its disk save succeeds. Failed saves leave the queue and optimistic
cache unchanged and return an error. The play loop propagates marking errors; reclaiming an
orphaned flow node also propagates a failed `SettleRun` enqueue. Turn settlement logs a failed
usage enqueue. Once persisted, reports retain their ids through retries and restarts, including
when delivery succeeds but saving the reduced queue fails.

| Harness | Mapping |
| --- | --- |
| Claude Code | Sum `modelUsage` across models, including subagents. Add cache reads and writes to Claude's uncached input. CLI versions before 2.1.277 report process totals; newer versions restore session totals, so the driver subtracts its saved baseline. Without a baseline, use current-turn counters and reported child usage. Streaming counters retain observed usage when a process fails before its result. |
| Pi | Subtract the starting `get_session_stats` from the final snapshot, including tools, compactions and retries. Add both cache counters to Pi's uncached input. Completed-message usage provides a fallback if final stats cannot be read. |
| Codex | Keep `turn.completed.usage` input/output totals and map cache and reasoning breakdowns alongside them. |
| Muse | Sum each completion's counted-once `promptTokens` and output, preserving cache and reasoning. Include observed compaction usage, child snapshots once, later child updates during draining, and usage from native turns restarted after a blockage. |

When a report supplies a total without a complete split, retain the remainder as approximate input
tokens. Cache-only and reasoning-only reports still contribute to the input/output totals.
Claude's private `claude-usage/<session-id>.json` files under the worker state directory retain
the session baseline across worker restarts; they contain counters only.

The source contracts are [Claude's cost tracking](https://code.claude.com/docs/en/agent-sdk/cost-tracking),
[Pi's session statistics](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/docs/rpc-commands.md),
the [Codex stream](https://learn.chatgpt.com/docs/non-interactive-mode), and
[Muse's token notifications](https://meta-models.github.io/muse-code-sdk/next/generated/msp/notifications/session-tokenusage/).

A **Shutdown flow node** (`"type": "shutdown"`) is terminal. The runner marks it `done`
before invoking `KIAO_WORKER_SHUTDOWN_COMMAND` so the completion is recorded before poweroff.
With an empty command, the runner marks it `error` and ends the run. All deployments can store
and edit it, so boards retain the configuration when copied between deployments.

A **Scheduler flow node** waits for a duration or until `at`, a local `YYYY-MM-DDTHH:mm`
interpreted on the runner machine. A datetime in the past continues immediately. During a wait
the run is `scheduled` and **Stop** cancels the wait before the successor starts.

A **Bitbucket PR Status** or **Bitbucket Commit Status** flow node keeps its claim while the run is
`polling`. It reads the runner's Atlassian credentials when the event starts. Commit status
checks follow Bitbucket's paginated build results. The Bitbucket client retries transport
failures, HTTP 429 and server errors, and honours `Retry-After` when present. Stop cancels
both the wait and any request in flight. A match completes the flow node and passes its incoming
JSON along with the normal success transition. [Flow node configuration](/exchange/dashboard/src/plugins/hybridflow/README/flow-node-types.md)
