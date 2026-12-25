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

All files below belong to `internal/hybridflow-runner/playback/`. They share the runner's
dependencies and state within one package, keeping transitions and the lock protocol private.

| File | Owns |
| --- | --- |
| `chain_runner.go` | Dependencies, run registry, Play/Stop/Resume/Restart/Forget and conversation lifecycle callbacks. |
| `chain_state.go` | Shared `ChainRun` state, snapshots, wake signal, notifications and state transitions. |
| `chain_run.go` | One execution's context and completion channel, the loop cursor, retry budget, visited flow nodes and dispatch by flow node type. |
| `chain_successor.go` | Fresh successor selection, post-success compaction and conversation handover. |
| `chain_ai.go` | Agent and input preparation, AI attempts, blocked-conversation recovery and common result handling. |
| `chain_automatic.go` | Scheduler waits, polling event lifecycle and machine shutdown. |
| `chain_harness_usage.go` | Check the selected harness account and limit against the usage threshold. |
| `chain_bitbucket.go` | Cancellable Bitbucket status waits inside the automatic flow node claim. |
| `chain_system_script.go` | Supervised script execution, timeouts, cancellation and exit-code routing. |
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

See the [task lifecycle](/docs/architecture/hybridflow-execution.md) for AI and Human tasks.
A Shutdown ends the run and powers off the runner machine. A Scheduler waits for its duration
or scheduled time before the run advances. The runner records each result on its flow node.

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
The **run registry lives in the worker process**. It keeps ended runs available for Restart or
Forget. Starting a run trims the ended entries to the most recent 20. A worker restart clears
the list. Run logs in `chain-runs/` survive in the worker state directory.
The list reaches every open socket as a `chainRun` frame, and `hello` carries it, so a tab that
connects mid-run draws the board correctly without polling.
`GET /hybridflow-runner/chain-runs` returns the run list. Use `play` to start a run and send the run
ID to `stop`, `resume`, `restart` and `forget`.

After an abrupt worker exit, a flow node can still carry its previous run's claim. An explicit
Play can recover the claim. For a script, recovery requires that run's log in local
worker state because another worker may still be running the script.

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
a controlling PTY. A host continuation starts in the DCMS root. A profiled continuation reapplies the original policy in a fresh container. Environment overrides and the exit-code route belong to
the original invocation. The shell survives a viewer disconnect. Worker restart preserves
the transcript and marks any unfinished script attempt interrupted. [Socket frames](../../../docs/solution-design/partitions/conversations/socket-frames.md)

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
(Europe/Paris)`, Muse's `resets at 2026-10-23T09:59:32Z`, a `429`'s `retry-after` — so the run reads that moment and holds the flow node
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
| Mistral Vibe | Read input, output and cached reads once from the final ACP `session/prompt` usage. Ignore cumulative session updates. |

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

A **Harness usage** event keeps its claim in `polling`. It resolves the selected harness on the
runner and calls its `HarnessUsage.Usage()` on entry and every 10 minutes. The runner uses the
duration in minutes to identify the window. It compares the percentage used against the
inclusive threshold. A match forwards the original input once through `completeAutomatic`.
Stop releases the wait even during a bounded quota read and discards any late result.

The options response marks offered harnesses that implement the usage port with `supportsUsage`.
The editor requests the selected account's limits when the list opens. The runner uses the
ordinary quota read, so Muse reuses observations without starting a turn. A missing harness or
usage port fails the event. Failed reads and missing, invalid or expired windows produce a
warning and another check after the interval.

A **Bitbucket PR Status** or **Bitbucket Commit Status** flow node keeps its claim while the run is
`polling`. It reads the runner's Atlassian credentials when the event starts. Commit status
checks follow Bitbucket's paginated build results. The Bitbucket client retries transport
failures, HTTP 429 and server errors, and honours `Retry-After` when present. Stop cancels
both the wait and any request in flight. A match completes the flow node and passes its incoming
JSON along with the normal success transition. [Flow node configuration](/docs/user-manual/hybridflow/flow-node-types.md)

## Container execution and delegation

The card stores the worker profile ID in `containerProfile`. Dashboard sends Play to the profile-specific URL. hybridflow-store checks the runner’s `X-Kiao-Container-Profiles: 1` capability while locking the row. The runner takes the script and profile ID from the claim response and checks that ID against the request. It saves the worker profile’s SHA-256 revision on the terminal. [Playback protocol](../../../docs/solution-design/partitions/hybridflow/chain-runs.md)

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

**Bitbucket status reads.** The `bitbucket-status` transport uses the same authenticated PR and commit clients as the board events. One `/delegate` request performs one check with the current vault identity. The outbound transport matches every GET to the HTTPS origin and exact resource, including commit pagination. Page links may carry `page`, `pagelen` and the fixed field selection. Redirects and links to another path fail the check. Only a known PR state or the client's aggregate build state is encoded for the script. The execution context and a ten-second deadline cover the whole check. [Bitbucket transport](../internal/hybridflow-runner/bitbucket/delegation.go) · [Owner example](/docs/user-manual/deep-dive/container-profiles.md#read-a-bitbucket-pull-request-or-commit-status)

From the worker directory, run `go test -race ./internal/hybridflow-runner/bitbucket ./internal/core/containerexec`. With the pinned Go image and Alpine probe loaded, run `KIAO_TEST_CONTAINER_EXEC=1 go test -race ./internal/hybridflow-runner/http -run '^TestDockerDelegatedBitbucketStatus$' -count=1`. The card runs curl against its Unix socket. A local TLS service checks authentication and a second server counts redirect requests. The test inspects the shell environment, response headers and bodies, run log and terminal. [System Script integration test](../internal/hybridflow-runner/http/container_bitbucket_test.go)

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

The conversation records the profile ID, revision and resolved working directory. The V068 store also requires the container-agent capability when a runner claims a profiled AI task. The runner checks the claimed ID before it starts or resumes the linked conversation. Every start revalidates the profile and its grants, prepares the pinned publication, and gives the executor the real working directory, prompt and JSONL streams. Each conversation and profile revision has its own writable Docker volume. Codex resolves the thread ID within that volume and can reopen both plain and compressed journals. The CLI and its stdio MCP children use the profile image, UID and mount namespace. [Conversation protocol](../../../docs/solution-design/partitions/conversations/conversations.md) · [Container driver](../internal/hybridflow-runner/harnesses/codex/container.go)

The worker authenticates each allowed inference request with the dedicated OpenAI project key. The Unix listener binds the request to the execution, endpoint, method and selected model. The in-container MCP endpoint uses a separate local token and opens a rooted file descriptor for each granted mount. It supports file metadata, list, read and writable updates. It cannot dispatch a host command or a worker API call. [Inference transport](../internal/core/containerexec/responses.go) · [Scoped files](../internal/core/containerexec/codex_files.go)

For the CLI integration test, set `KIAO_TEST_CONTAINER_EXEC=1` and `KIAO_TEST_CODEX_IMAGE` to the digest of a local image with native Codex that can read compressed journals, Node.js 24 and Git. Run `CGO_ENABLED=0 go test ./internal/hybridflow-runner/http -run TestDockerCodexConversation -count=1` from the worker directory. The test interprets a local Responses stream with the real harness, calls native Git and a packaged MCP server, resumes plain and compressed journals and exercises revocation. The browser test uses the same image setting, a temporary worker and a disposable V068 store at `E2E_HYBRIDFLOW_URL`. [CLI and MCP test](../internal/hybridflow-runner/http/container_codex_test.go) · [Dashboard scenario](/e2e/tests/dashboard/chat-conversations.spec.ts)

### Claude Code, Muse, Pi and Mistral Vibe turns on a profile

Declare the supported harness IDs in the profile's `agentHarnesses` list. The pinned image supplies the corresponding CLI and its local model configuration. Pi reads `/etc/kiao/harness-profiles.json` inside that image. The worker stages the native driver helper and the approved publication, checks the profile revision, and starts the driver in the same non-root, network-isolated container as its children. The worker carries the public turn, events and decisions over standard streams. Session state stays in a Docker volume scoped to the conversation, harness and profile revision. An unavailable image, unsupported harness, changed profile or failed launch ends the turn. [Worker driver](../internal/hybridflow-runner/harnesses/isolated/driver.go) · [Image-side driver](../internal/hybridflow-runner/harnesses/isolated/native/helper.go) · [Local Docker tests](../internal/hybridflow-runner/http/container_http_broker_test.go)
