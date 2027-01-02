---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Playing a board

← [worker](/operation/worker/docs/README.md) · assumes [Conversations and turns](/operation/worker/docs/conversations.md).

**Playing a board** is owned by `hybridflow-runner/playback`. A board is rows in the
hybridflow-store, reached through `boards.BoardStore`; a **chain run** plays one of its
flow nodes and then whatever that flow node names after it, filing the agent's answer under
each flow node and marking it. The worker owns the loop, so it continues with no browser connected.

## Playback responsibilities

Keep transitions and lock ordering private to [playback](../internal/hybridflow-runner/playback).
AI attempts and blocked forks share fault interpretation, structured
output validation and completion marks. Interruption takes precedence over fault and
output interpretation.

`ChainRunner.Mu` protects the registry and mutable `ChainRun` state. Each loop alone owns
its cursor, prompt mode and retry count. `startLocked` captures a `runExecution`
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

The trail records the first completion of each node for run snapshots. Successor selection
follows the live links on each pass. A parallel gateway releases its local reservation
after settling its claim so an outgoing branch can return while the gateway's run is ending.
The runner sends a successful result as `done`. Hybridflow-store assigns the board status
and completion sequence. The board cache applies the same rule while a result is queued,
so successors can read a repeatable node's output after it returns to Ready.

## Required Hybridflow

An [AI card requiring Hybridflow](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/chain-runs.md#require-hybridflow-for-an-ai-card)
must pass the MCP handshake and an authenticated `GET /hybridflow-runner/changes?limit=1`
before the runner records a turn or spawns a harness. The read uses the bound worker and its
configured `hybridflow-store`. The worker issues a temporary credential for the check, revokes
it on return and keeps the store's service credential in the worker.

The read has **3 seconds per attempt** and **6 seconds total**. The runner retries once on a
timeout, interrupted connection or transient HTTP status. Authentication refusals, invalid
configuration and unexpected responses end the check immediately. The explicit agent diagnostic
uses the same store check.

The run log records `hybridflow_mcp_unavailable` for a transport or binding failure and
`hybridflow_store_unavailable` for a failed store read. It records the stage and cause without
credentials or upstream response bodies. The runner releases the refused card as `interrupted`,
so Play can start it again. While the store is unreachable, the existing spool holds the pending board update.
The runner records the effective requirement with the published configuration when a turn starts.

An optional Hybridflow MCP remains available when its handshake succeeds. A store failure
appears in the tool result and a later call can succeed after the store recovers. Board playback
still uses the normal claim and execution record.

## Runner delegation

[Playback contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/chain-runs.md)
defines selection and message delivery. Each worker makes outbound requests to the same
Hybridflow store using the deployment's service credential. Assign a distinct runner ID
to each target. Saving a changed ID restarts its receiver and heartbeat. The listener
needs no browser or inbound worker connection.

[Transfer](../internal/hybridflow-runner/playback/chain_transfer.go) keeps the public run
on the launching worker. The [receiver](../internal/hybridflow-runner/playback/delegated_run.go)
registers the remote ID before reading the board or resolving the agent. The origin can
inspect the run and request Stop during preparation. The target checks the assignment,
permissions and profile before claiming the card. A refusal ends the registered run with
the reason. A Stop during preparation prevents the claim.

The origin polls by remote ID, copies completed script attempts by offset and forwards
Stop. It regains control when the assignment changes. Recurring occurrences and parallel
branches appear as independent, controllable runs.

If the launch reply is lost, the origin checks the same ID for up to 20 seconds without
resending Start. An older worker can report the ID as unknown until preparation finishes.
The origin keeps checking that response only while awaiting the first confirmation.
An explicit refusal ends the run immediately. If confirmation never arrives, the ending
names the target and remote ID so the operator can check the target before restarting.

Verify with `go test -race ./internal/hybridflow-runner/http -run TestDelegat`.
The test uses two worker roots, a shared board and a Python script that prints its
working directory. It drops the first reply and checks for a single launch, the inherited
runner, the input on return, target permissions, cancellation and refusal diagnostics.
The AI tests hold agent resolution open while the origin inspects or stops the run.

## Flow node execution

See the [flow node playback guide](/docs/user-manual/hybridflow/playing-flow-nodes.md) for how the runner and operators complete tasks.
A Shutdown ends the run and powers off the runner machine. A Scheduler waits for its duration
or scheduled time, or starts its successor repeatedly. The runner records each result on its flow node.

After the worker binds its HTTP listener, it looks up enabled **Kiao Ready** events once
across live boards. It skips discovery without a configured store. If the store is unreachable
or returns a server error, the worker retries discovery with a delay that doubles from one
second to one minute. It collects all pages before starting any runs and stops waiting on shutdown.

The worker compares `settings.runner` with its current runner ID. An empty selection allows
every worker, even one without an ID. The worker skips events assigned elsewhere and sends
its `runnerId` with the claim when configured. The store rechecks activation and the selected
runner under the claim lock. Each eligible event starts a separate run through the usual
Play checks. The worker rereads the event before execution. Like Start, Kiao Ready prepares
the context folders before following its successor. Restarting the heartbeat, opening Dashboard
or editing a board does not repeat discovery.

A **Call task** requires a live claim. The worker reads the start event's current board by
node ID and plays it as a separate run following the event's runner assignment. A start succeeds after folder
preparation and the event's completion write. The event publishes the selected input,
literal description or no value. The caller always forwards its own input to its successor.

With `call.wait` enabled, the worker counts the called run and its parallel branches under
the runner lock. Suspension preserves membership. A terminal result releases each branch
once, even if the run is later restarted or forgotten. Any failed branch prevents local
succession. Stopping the caller wakes the wait without stopping the other run. The call
ancestry prevents re-entry through a nested call.

Before launching the harness for a published agent, the worker records the **agent publication
and resolved settings** in hybridflow-store. The worker reads `hasBrokerManifest` only during
[credential discovery](../internal/hybridflow-runner/boards/agent_connections.go). It keeps
this catalogue hint out of conversation snapshots and task execution records.

The runner checks the **turn outcome before the task status**.

1. A **chat interruption** suspends the chain even when stopping the process produces an error.
2. A **nonzero exit** or an explicit `failed` verdict takes precedence over all assistant text.
   The runner classifies the failure for retry or marks the task `error` and ends the run.
   Progress and the diagnostic stay in the [conversation](conversation-folder.md).
3. A **form** in a successful turn suspends the task for input.
4. The **final reply** can supply one fenced `task-status` block containing `done`, `blocked`
   or `error`. Omission defaults to `done`. Malformed or duplicate blocks yield `error`.
   Only `done` validates structured output, saves workflow values and allows succession.
   The active run claim covers the status and exports.

When Codex tags its messages, the runner reads the task status, structured output and workflow
values from its `final_answer`. If the phase of the answer is unknown, it looks for unclassified
text after the last tool call. The transcript retains commentary and partial answers.

Before advancing, the runner waits for **process release** on the exact turn it started or
joined. A requested `/compact` runs in the completed task's conversation, including in
`end` mode. Only successful compaction allows the successor to start, once the compaction
turn has released its slot. In `end` mode the successor uses a separate conversation.
Stopping the run during cleanup lets the runner file the reply without starting another turn.

A parallel gateway ends an early arrival's run and leaves the flow node available. Once all
incoming branches have completed, the last arrival claims the parallel gateway atomically and
starts an independent run for each runnable automatic branch. It marks Human successors as to do.
[Gateway rules](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md#passerelles)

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
The **run registry lives in the worker process**. It keeps ended runs available for Restart or
Forget. Starting a run trims the ended entries to the most recent 20. A worker restart clears
the list and restores active recurring Schedulers from local state. Run logs in `chain-runs/` survive in the worker state directory.
The list reaches every open socket as a `chainRun` frame, and `hello` carries it, so a tab that
connects mid-run draws the board correctly without polling.
`GET /hybridflow-runner/chain-runs` returns the run list. Use `play` to start a run and send the run
ID to `stop`, `resume`, `restart` and `forget`.

After an abrupt worker exit, a flow node can still carry its previous run's claim. An explicit
Play can recover the claim. For a Call task, script or Scheduler, recovery requires that run's
log in local worker state because another worker may still own the claim. An automatic arrival can
also release an orphaned Scheduler claim. A cached Scheduler claim held by a different run blocks
the new activation until hybridflow-store confirms the release.

The run reads the board afresh at every step and finds its flow node by id. Waiting events
forward the input they received when they started.

A script starts after a live store claim. The worker sends `X-Kiao-Script-Types: 1` to
indicate it can run Python and Node.js. The store checks this capability under the row lock
and returns the current `scriptType` and source. A missing type selects the legacy shell.
An unknown type stops playback before launch.

The worker resolves `workingFolder` as a
DCMS directory or context reference. An empty field selects the DCMS root. On the worker host,
the process starts in that directory. A card naming a profile uses the executor's path mapping
to start inside the mount that covers its folder. The terminal records the resolved directory
and the profile revision for shell continuation. The supervisor reaps descendants when the script exits.
Stop and the configured timeout cancel the entire process tree. An interruption or error requires
an explicit play of the script card before the worker attempts it again. The claim taken for an
arrival enforces the same rule.

After the claim, the worker resolves the card's `environment` templates with the node context
and a snapshot of the current Credential Store. Only this field resolves credential
references. The vault's script reader accepts `{{credential.PROJECT.NAME.secret}}` when
the manifest selects an entry whose stored usage is `script-secret`. Only an owner edit
in Credential Store can grant that usage. The same reader serves every play path. A denied
or missing reference stops the attempt before launch. The diagnostic names the environment
variable and reference. Approved values reach the child through its process environment.

The worker matches the exit code against the routes captured at claim time and checks that
the selected link still exists before continuing. The worker compiles a selected schema
from the claim before launching the interpreter. After an accepted exit, `ScriptOutput`
reads the masked stdout using the [shared export contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/structured-task-data.md).
It rejects a truncated typed stream because another block could follow the retained prefix.
The worker saves each script result with up to 16 KiB of each output stream under
`chain-runs/<run-id>/run.jsonl`, with verbatim occurrences of injected secrets masked. Dashboard
and the MCP tool `run_script_logs` read the entries through
`GET /hybridflow-runner/chain-runs/{id}/script-logs`.

Each claimed script attempt also creates a worker-owned **terminal**. Its identity, result
and recent output live under `terminals/<id>/` in the worker state directory. Each stream
holds back a possible credential prefix until a match can be masked or ruled out. The terminal
receives those masked bytes before the per-stream run log applies its size limit.

A terminal subscription replays retained output and then follows new bytes by offset. After
the script settles, an explicit continuation starts a supervised interactive `/bin/sh` with
a controlling PTY. A host continuation starts in the DCMS root. A profiled continuation reapplies the original policy in a fresh container. Environment overrides and the exit-code route belong to
the original invocation. The shell survives a viewer disconnect. Worker restart preserves
the transcript and marks any unfinished script attempt interrupted. [Socket frames](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/socket-frames.md)

With [stalled turn recovery](quiet-turns.md) enabled, the worker can resume a silent turn
once. If recovery fails, playback moves the task to one fork, even after partial output.
This path has its own limit and leaves the retry budget for provider errors unchanged.

[`ReplyFault`](../internal/hybridflow-runner/harnesses/faults/chain_run_fault.go) also
recognizes short CLI error notices at the start or end of the reply. A harness diagnostic
can signal a failure without a final answer, or a usage limit even after partial work.
A successful answer after reconnection can proceed. For overload or a dropped connection,
the runner waits 20 minutes and retries the same task up to three times.

**A usage limit is a clock rather than a failure**, and is the one error waited out on its own
terms.
Its notice says when it lifts — `Claude AI usage limit reached|1750000000`, `resets 7:10pm
(Europe/Paris)`, an ISO timestamp such as `resets at 2026-10-23T09:59:32Z`, a `429`'s `retry-after` — so the run reads that moment and holds the flow node
until it, plus a minute; the twenty-minute wait would spend all four tries inside the first hour of
a five-hour window. The flow node is marked `waiting-refresh` in the document and the run reports
itself `refreshing`, because hours of `running` is a spinner over a card nothing is happening to.
If the provider's reset has already passed when the runner handles it, the one-minute wait starts then.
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

**Chat Stop suspends the run.** Board Stop lets the turn finish and record its result,
then ends the run without offering to continue.

**A failed AI task releases its claim and ends the run.** If the worker recorded `error`
on the task with this run's execution conversation, it keeps the trail, current input and
pending workflow assignments for a [retry from Chat](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/chain-runs.md).
The worker rechecks the run, task and conversation before accepting the new message.
The store checks the failure and conversation again when claiming the task. During an outage,
the spool checks the cached board and saves the same conversation ID for replay.
Declining the retry, restarting the run or claiming the task again clears the old offer.

**Every harness reports its consumption on the AI flow node.** Turn settlement queues one usage
report, including failed or interrupted turns with observed usage, independently of the play loop.
No reported usage means unknown; an unpriced report stays unpriced. Input and output are full
totals: cache reads/writes are included in input, and reasoning is included in output.

The [board spool](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md) confirms a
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
| Mistral Vibe | Read input, output and cached reads once from the final ACP `session/prompt` usage. Ignore cumulative session updates. |

When a report supplies a total without a complete split, retain the remainder as approximate input
tokens. Cache-only and reasoning-only reports still contribute to the input/output totals.
Claude's private `claude-usage/<session-id>.json` files under the worker state directory retain
the session baseline across worker restarts; they contain counters only.

The source contracts are [Claude's cost tracking](https://code.claude.com/docs/en/agent-sdk/cost-tracking),
[Pi's session statistics](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/docs/rpc-commands.md)
and the [Codex stream](https://learn.chatgpt.com/docs/non-interactive-mode).

An **End event** (`"type": "end"`) completes like the last step of a chain. When folder deletion
is enabled, the runner resolves the workflow folder and checks the ownership record published
with that directory by Start or Kiao Ready. The record binds the workflow ID to its folder path and stays
available through a Human step or a worker restart. The worker removes a matching directory
and then marks End `done`. A removal error leaves the node in `error` with a run notice.

A **Shutdown flow node** (`"type": "shutdown"`) is terminal. The runner marks it `done`
before invoking `KIAO_WORKER_SHUTDOWN_COMMAND` so the completion is recorded before poweroff.
With an empty command, the runner marks it `error` and ends the run. All deployments can store
and edit it, so boards retain the configuration when copied between deployments.

A **Scheduler** with a duration or local datetime continues once per activation. A new
activation counts a duration from its own start, and a past datetime continues immediately.
A daily, weekly or monthly Scheduler keeps a `scheduled` run.
Its `retryAt` is the next occurrence on the runner's local clock. Each occurrence requires
a live store write that records the original input as output and advances the completion
sequence while retaining the claim. The worker reads the updated board and starts a
separate run on the current link or marks a manual task **To do**. A busy successor or
an unavailable store skips that occurrence. The spool never replays a trigger. Run logs
record the next deadline and each completed wait or occurrence.

The worker saves one activation per run under `recurring-schedules/` in its state directory.
It retains the board and node IDs, calendar rule, owner, run identity, original input and
trail independently of log retention. Shutdown cancels the local timer. Startup
restores the wait from the next future date without replaying earlier steps. The store
checks the claim and rule again before each trigger. Stop removes the activation, releases
the claim and leaves any started branches running.

A **Harness usage** event keeps its claim in `polling`. It resolves the selected harness on the
runner and calls its `HarnessUsage.Usage()` on each entry and every 10 minutes while waiting.
The runner uses the duration in minutes to identify the window and compares the percentage used
against the inclusive threshold. A match forwards the original input once through `completeAutomatic`.
Stop releases the wait even during a bounded quota read and discards any late result.

The options response marks offered harnesses that implement the usage port with `supportsUsage`.
The editor requests the selected account's limits when the list opens. The runner uses the
harness's ordinary quota read. A missing harness or usage port fails the event. Failed reads and missing, invalid or expired windows produce a
warning and another check after the interval.

## Container execution and delegation

The card stores the worker profile ID in `containerProfile`. Dashboard sends Play to the profile-specific URL. hybridflow-store checks the runner’s `X-Kiao-Container-Profiles: 1` capability while locking the row. The runner takes the script and profile ID from the claim response and checks that ID against the request. It saves the worker profile’s SHA-256 revision on the terminal. [Playback protocol](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/chain-runs.md)

After `resolveScriptEnvironment`, playback selects a fixed command for the claimed type.
For `system`, `/bin/sh` reads a private file with stdin at EOF. A container receives the
source on stdin and writes the file into its private tmpfs. For `python` and `nodejs`,
`python3 -u -` and `node -` read source directly from stdin so local imports resolve from
the task folder. Profiles use `/usr/bin/env` to find the interpreter inside the image.
All three commands share the output writers, cancellation context and exit-code routes.

An agent adapter calls `Executor.Revision`, then `Executor.Start` with that revision, the profile ID, an absolute executable and argv, the actual working directory, approved environment and streams. A PTY request supplies its three slave descriptors. `Start` reports preparation failures directly. The caller can stop a running process with `Process.Stop`. `Process.Wait` returns its exit code and any execution or cleanup error. [Executor contract](../internal/core/containerexec/executor.go)

`toolbox/install.Service.ContainerWorkspace` qualifies that directory and the execution's empty
private control directory on the same Docker client and Unix endpoint. The executor stages only
the resources needed by the invocation in its `.kiao-execution-*` directory outside DCMS. It
binds the startup FIFO, delegation socket and staged resources individually. A worker subprocess
owns the container ID and removes the container and its controls when the worker closes its pipe.
A terminal continuation checks the saved profile revision and launches a new container. Its
transcript remains readable independently of Docker availability. [Control placement](../internal/core/containerexec/control.go)

**G1 · Delegated credentials.** Each execution with a channel grant receives a private Unix listener. The broker matches the transport, destination, resource and operation against this execution’s grant table. Worker application assembly registers the transports. `Transport.Check` validates the credential and service binding before launch. `Transport.Execute` rechecks that binding and uses the request context for cancellation. The `http-status` transport returns the authenticated HTTP status. The `git-ssh` transport streams the pack service selected by the grant. [Transport interface](../internal/core/containerexec/delegation.go) · [Owner configuration and wire example](/docs/user-manual/deep-dive/container-profiles.md)

**Declared HTTP operations.** A profile's `httpGrants` bind an approved integration revision, operation and resource to a named worker connection. A System Script and an agent call `POST /delegate/http` on their execution's `KIAO_CHANNEL_SOCKET`. The worker validates the inputs, authenticates to the approved HTTPS origin and projects the service's JSON into public fields. Ending the execution cancels requests and removes its socket. [Wire format, owner commands and limits](http-broker.md)

**GHCR image publication.** A `ghcr-push` grant authorizes `PUSH` for one exact repository
and tag. The worker checks the repository binding of a named `GHCR_PUBLISH.*` credential
on launch and on every request. The qualified Docker engine pushes its already-tagged local
image. The worker stores the temporary Docker auth file in the private execution directory,
removes it when the push ends, and returns the approved reference on success. Ending the
execution cancels in-flight pushes. [GHCR transport](../internal/core/containerexec/ghcr.go)

### Git SSH for scripts and agents

A `git-ssh` grant enables the container form of the existing `credential-git-ssh` hook. The executor stages the running worker executable read-only in the container and sets `GIT_SSH_COMMAND` and `GIT_SSH_VARIANT` for its children. An agent uses the same `Revision`, `Start`, `Stop` and `Wait` contract as a System Script. It can pass `/usr/bin/git` and argv directly, or launch a harness that spawns Git from its working directory. The vault path and the private SSH identity stay on the worker. Host Git consumers continue to use their installed Git configuration. [Git hook](../internal/core/credentials/git.go) · [Container wiring](../internal/core/containerexec/executor.go)

| Admission criterion | Enforcement |
| --- | --- |
| The execution owns a live grant | The helper opens a WebSocket on the invocation's Unix listener. The worker matches `git-ssh`, the SSH destination including user and port, the exact repository path and `read` or `write`. The grant names the credential. |
| The vault entry is still bound to the repository | At launch and again on each request, the worker resolves the named `GIT_SSH.*` entry. It checks the URL, private key and pinned SSH server public key. A write also requires the entry's push permission. |
| The server proves its identity | The worker negotiates the pinned key's algorithm and verifies the key during the SSH handshake before client authentication. It opens one SSH session with the selected identity. |
| The operation has a fixed remote command | `read` selects `git-upload-pack`. `write` selects `git-receive-pack`. The worker constructs the command with the validated repository path. The server enforces its deploy-key repository rights, branch protections and hooks. |
| The result and lifetime are bounded | Binary frames carry pack bytes in chunks of at most 32 KiB. Input EOF and successful remote exit are distinct control messages. SSH stderr and worker error details stay out of the stream. Stop, timeout, normal exit and failed launch revoke the listener and close any active SSH sessions. |

The helper accepts Git's port and protocol-negotiation arguments. The SSH session uses the server's default Git protocol advertisement. Further transports need their own admitted operations, destination and resource bindings, service-side permissions, public response contract and cancellation tests. [Git transport](../internal/core/containerexec/git_ssh.go) · [SSH binding](../internal/core/credentials/git_delegation.go) · [Git pack protocol](https://git-scm.com/docs/gitprotocol-pack)

Run `KIAO_TEST_CONTAINER_EXEC=1 go test -race ./internal/core/containerexec ./internal/hybridflow-runner/http` from the worker directory. Load the pinned Alpine probe, Python, Node.js and Git-equipped Go images named in the tests. The Git test creates disposable SSH identities and a bare repository on loopback. Dashboard scenarios use a throwaway store selected by `E2E_HYBRIDFLOW_URL`. [Git integration test](../internal/hybridflow-runner/http/container_git_test.go) · [Container lifecycle tests](../internal/hybridflow-runner/http/container_script_test.go) · [Dashboard scenario](/e2e/tests/dashboard/hybridflow-system-script.spec.ts)

The executor resolves profile `source` paths from the DCMS root. A single mount may target
`/workspace` itself. Multiple mounts use distinct directories directly under `/workspace` so each
target exposes its own source. The executor derives the Docker working directory from the mount that
contains the resolved task folder. A `/` grant therefore starts a task or terminal with an empty
folder at the mount target. The same mapping supplies linked image paths. Admission checks that
the root is physically disjoint from worker state, the vault, native credential paths and the
control directory. It reports recognizable private remnants before launching the container. The
bootstrap checks the mounted identities and verifies write access on `rw` sources. A read-write
grant of the DCMS root uses its non-root owner UID and GID, falling back to the default identity
for a root owner or to the default GID for a root group. This lets new files preserve checkout
ownership without changing permissions on the host. [Mount layout](../internal/core/containerexec/mounts.go) · [Disposable Git and Docker test](../internal/hybridflow-runner/http/container_root_test.go)

### Codex turns on a profile

The conversation records the profile ID, revision and resolved working directory. The V068 store also requires the container-agent capability when a runner claims a profiled AI task. The runner checks the claimed ID before it starts or resumes the linked conversation. Every start revalidates the profile and its grants, prepares the pinned publication, and gives the executor the real working directory, prompt and JSONL streams. Each conversation and profile revision has its own writable Docker volume. Codex resolves the thread ID within that volume and can reopen both plain and compressed journals. The CLI and its stdio MCP children use the profile image, UID and mount namespace. [Conversation protocol](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/conversations.md) · [Container driver](../internal/hybridflow-runner/harnesses/codex/container.go)

The worker authenticates each allowed inference request with the dedicated OpenAI project key. The Unix listener binds the request to the execution, endpoint, method and selected model. The in-container MCP endpoint uses a separate local token and opens a rooted file descriptor for each granted mount. It supports file metadata, list, read and writable updates. It cannot dispatch a host command or a worker API call. [Inference transport](../internal/core/containerexec/responses.go) · [Scoped files](../internal/core/containerexec/codex_files.go)

For the CLI integration test, set `KIAO_TEST_CONTAINER_EXEC=1` and `KIAO_TEST_CODEX_IMAGE` to the digest of a local image with native Codex that can read compressed journals, Node.js 24 and Git. Run `CGO_ENABLED=0 go test ./internal/hybridflow-runner/http -run TestDockerCodexConversation -count=1` from the worker directory. The test interprets a local Responses stream with the real harness, calls native Git and a packaged MCP server, resumes plain and compressed journals and exercises revocation. The browser test uses the same image setting, a temporary worker and a disposable V068 store at `E2E_HYBRIDFLOW_URL`. [CLI and MCP test](../internal/hybridflow-runner/http/container_codex_test.go) · [Dashboard scenario](/e2e/tests/dashboard/chat-conversations.spec.ts)

### Claude Code, Pi and Mistral Vibe turns on a profile

Declare the supported harness IDs in the profile's `agentHarnesses` list. The pinned image supplies the corresponding CLI and its local model configuration. Pi reads `/etc/kiao/harness-profiles.json` inside that image. The worker stages the native driver helper and the approved publication, checks the profile revision, and starts the driver in the same non-root, network-isolated container as its children. The worker carries the public turn, events and decisions over standard streams. Session state stays in a Docker volume scoped to the conversation, harness and profile revision. An unavailable image, unsupported harness, changed profile or failed launch ends the turn. [Worker driver](../internal/hybridflow-runner/harnesses/isolated/driver.go) · [Image-side driver](../internal/hybridflow-runner/harnesses/isolated/native/helper.go) · [Local Docker tests](../internal/hybridflow-runner/http/container_http_broker_test.go)
