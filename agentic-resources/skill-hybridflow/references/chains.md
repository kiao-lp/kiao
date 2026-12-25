---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Chains and execution

Read to connect cards, choose conversation behavior, configure control cards or diagnose why
execution stops. For data passed across these links, read [structured data](structured-data.md).
For revisions and safe editing, read [operations](operations.md).

Start and inspect work with the runner tools. [Run lifecycle](execution/runs.md)

## Connections

Only explicit successor links define execution order. Dragging, grouping and tagging do not.

| Type | Incoming links | Outgoing links |
|---|---|---|
| AI, Human, Scheduler, Harness usage, Bitbucket PR Status, Bitbucket Commit Status | At most one | At most one, in `onSuccess.flowNode` |
| Start | None | At most one, in `onSuccess.flowNode` |
| Shutdown | At most one | None |
| Parallel gateway | Several | Several, in `onSuccess.flowNodes` |
| Exclusive gateway | Several | Several, in `onSuccess.flowNodes` |
| Limiter | At most one | At most two, in `onSuccess.flowNodes` order |
| Script | At most one | At most one, in `onSuccess.flowNodes`. [Exit-code routing](execution/system-scripts.md) |
| Note, Value, Role | None | None |

Targets must be different cards on the same board. Incoming link counts include branches and
links stored on archived cards. Unlink an occupied target before assigning another predecessor,
or insert a gateway to join branches. Batch creation, patches and link operations enforce these
limits. The runner validates topology before Play, restart and resume; repair invalid legacy
chains before starting them. Self-links are refused; a run stops when it reaches a card it has
already played. Do not use cycles as a repeat mechanism.

`board_chain_card` changes links and preserves conversation options. A target replaces the
successor of a single-successor card, including a Script. For gateways and limiters it
adds a branch idempotently. `flowNode: ""` clears outgoing links. To remove one branch, patch
`onSuccess` with the complete remaining `flowNodes` list and any other options it carries.
In Dashboard, dropping a Script's connector on its own card unlinks its successor.

## On success

```json
{"onSuccess":{"flowNode":"<successor-id>","mode":"continue","compact":true}}
```

| Key | Rule |
|---|---|
| `flowNode` | Single successor for tasks, Start and intermediate events. Empty ends the chain. |
| `flowNodes` | Linked branches for gateways and limiters, or the optional Script successor. Exclusive gateways evaluate `routes` in order. Scripts match `routes` by exit code. Limiters use the successor order. |
| `mode` | AI only: `end` (default) or `continue`. |
| `compact` | AI only: shorten this card's conversation after success; default false. |

`end` hands on no conversation. The next AI task uses its existing conversation or a new one;
if its existing chat is the one just ended, execution creates a fresh one. `continue` forks the
preceding conversation for the next AI task, preserving the source card's independent chat.
The transcript travels; a compatible native harness session travels when supported. Both tasks
must name the same working folder. Different folders stop continuation; use `end` for that boundary.

Compaction happens before any fork and can also be requested on a final AI task with no successor.
Mode and compaction belong to the source card even when its link is removed. Legacy `mode:
"compact"` is read as continue plus compaction; new writes use the two separate fields.
Only AI cards have conversation options, and their execution settings must be complete.

Schedulers, Harness usage, Bitbucket events, gateways, scripts, Shutdown and Human tasks
end AI conversation continuity. Structured data can cross waits and gateways even with `end` or compaction.

A success link is reached only after completion, including any required export validation.
It is not a condition on the exported verdict: consumers must interpret business results.
An error or interruption prevents normal succession. The runner's retry policy can retry an
error; success links do not provide failure handlers or guaranteed cleanup.

## Human steps

Reaching a non-archived Human task sets it to `todo` and ends the current automatic run.
Dashboard's Work button opens its instructions, criteria and submission editor. Submit completes
the task and offers a Human successor as `todo`. When chat execution is available, Dashboard
also starts a ready, runnable automatic successor if no run already holds it. An exclusive gateway
accepts each submission while earlier arrivals are running. If automatic start is unavailable,
start the successor with Play. Configure the intended successor in advance. Output validation
and preserving earlier results are covered in [structured data](structured-data.md#human-results).

## Start event

Create a card of type `start` and set `onSuccess.flowNode` to the first step. Play the card
from the Dashboard to complete it immediately and start that step. An unlinked Start ends the run.

## Schedulers

A Scheduler waits once, then follows its successor. Choose exactly one mode:

```json
{"title":"Pause","type":"scheduler","duration":"15m"}
```

```json
{"title":"Tonight","type":"scheduler","at":"2026-11-20T22:00"}
```

- `duration` counts from each play: positive `h`, `m`, `s` or `ms` components, including `1h30m`.
  Zero, negative and malformed waits are refused.
- `at` is `YYYY-MM-DDTHH:mm`, without seconds or zone, on the runner machine's local clock.
  A past datetime continues immediately.
- Setting one field nonempty clears the other. Sending both nonempty is refused; clearing both
  leaves the card incomplete.
- Play starts the wait, from the small button beside the clock or through a predecessor. A configured Scheduler offers Play in `ready` and can be replayed from `done`. Its title is edited in the panel and hidden on the canvas.
- The Scheduler is `running` while waiting and `done` when the wait finishes. Stop cancels the
  wait and leaves its successor unplayed. It has no task settings or conversation.

## Harness usage

Choose an available harness and a limit that account reports. This example waits until the
account has used at most 20% of its five-hour allowance.

```json
{"type":"harness-usage","harnessUsage":{"harness":"codex","windowMinutes":300,"operator":"<=","percent":20}}
```

Send the whole `harnessUsage` object when patching. Use the window duration in minutes
(10080 for seven days), `>=` or `<=` and a whole percentage used from 0 to 100.
The runner checks immediately and every 10 minutes while active. It retries missing or expired
readings. Muse uses its latest reported usage. The first match forwards the input to the
single `onSuccess.flowNode`. Stop cancels the wait.

## Bitbucket PR Status

Set `pullRequestId` to a number such as `42` for the worker's default repository, or
`workspace/repository#42` for a specific Bitbucket Cloud repository. Set `pullRequestStatus`
to `OPEN`, `MERGED`, `DECLINED` or `SUPERSEDED`. The worker reads the token and
repository defaults from its state directory's `atlassian.json` file.

The event checks immediately and continues on the first match. While waiting it passes
no result. On completion it forwards the incoming JSON to its successor. Stop interrupts the wait.

## Bitbucket Commit Status

Set `commitId` to a Git hash of 7 to 40 hexadecimal characters for the worker's default repository,
or to `workspace/repository@hash`. Set `commitStatus` to `INPROGRESS`, `SUCCESSFUL`, `FAILED` or
`STOPPED`. The token in the worker's `atlassian.json` needs repository read access.

The event checks the commit's build results immediately and continues on the first match. A failed
build takes precedence, followed by an in-progress build and a stopped build. `SUCCESSFUL` requires
all reported builds to succeed, and an empty list keeps the event waiting. Link the successor in
`onSuccess.flowNode`. The event forwards incoming JSON on completion. Stop interrupts the wait.

Both Bitbucket events accept value references in their identifier and target status fields.
For example, use `{{workflow.commitId}}` for a shared commit or
`{{input.pullRequestId}}` for the preceding card's pull request.
[Value references](structured-data.md)

## Gateways

### Parallel gateway

```json
{"title":"Both done?","type":"gateway","onSuccess":{"flowNodes":["<left-id>","<right-id>"]}}
```

Every card naming the Gateway is an incoming branch. The Gateway fires only when all incoming
branches are `done`. An arrival before that ends its run and leaves the Gateway untouched;
the last arrival fires it. Direct Play while branches remain unfinished is refused and names them.
A failed branch holds the AND join until resolved.

Firing starts every outgoing branch in parallel as a separate run and ends the arriving run.
Each AI branch uses its own conversation. A Gateway with no outgoing branches simply finishes;
with no incoming branches it can act as a split. It needs no task settings, description or mode.
For the order and shape of joined results, read
[structured data](structured-data.md#data-across-control-cards).

### Exclusive gateway

Link independent paths to a single `exclusive-gateway` and set one successor in
`onSuccess.flowNodes` with an empty `routes` list. Each predecessor completion activates the
gateway and passes its output to the successor. If another run is playing the successor, the
arrival waits for the card to become available.

If the condition reads a producer's output, link the producer to a card of type
`exclusive-gateway`. Link the possible successors in `onSuccess.flowNodes`, then define
the ordered `routes` array on the gateway.

```json
{
  "title": "Approved?",
  "type": "exclusive-gateway",
  "onSuccess": { "flowNodes": ["<publish-id>", "<review-id>"] },
  "routes": [
    { "condition": "has(input.approved) && input.approved == true", "flowNode": "<publish-id>" },
    { "condition": "true", "flowNode": "<review-id>" }
  ]
}
```

CEL reads the triggering predecessor's JSON as `input`, group values as `board`, `workflow` or
`context`, and board roles as `role.ID`.
Each evaluated condition
returns a boolean. The first `true` condition selects one successor and forwards any predecessor
output. Missing data, an evaluation error
or no matching condition marks the gateway `error`. Use `has(input.field)` to guard optional
fields in the predecessor object. An exclusive split starts one path, so a parallel join fed
by its alternatives would wait for every path. [Structured data](structured-data.md)

In Dashboard, link successors on the canvas or in **Linked successors**. Add and edit routes in
the gateway panel and drag the handles to set their order. With MCP or HTTP, patch `routes` with
the complete array in evaluation order. Unlinking a successor removes every route to it.

### Limiter

```json
{"type":"limiter","title":"Allow two passes","maxPasses":2,"onSuccess":{"flowNodes":["<first-id>"]}}
```

A limiter needs a live first successor. It follows that link while `remainingPasses` is positive,
spending one pass each time. At zero it follows the optional second link or completes the branch
at the limiter if the link is unset. A chosen successor receives any incoming JSON.

Change `maxPasses` or patch `resetPasses: true` to refill the counter. In Dashboard, set the
maximum and branches in the card panel and click **Reset counter** to refill it.

## Shutdown

```json
{"title":"Good night","type":"shutdown"}
```

Shutdown turns off the runner machine and ends the chain. It has no options, task fields or
successor. Put it after successful work by linking its predecessor to it; keep explanatory
text in a Note. A failed or interrupted earlier step never reaches Shutdown and leaves the
machine on.

The runner needs `KIAO_WORKER_SHUTDOWN_COMMAND`; blank makes Shutdown fail with `error`.
The installed executable supplies a default that the environment can override or clear.

## What a play writes

The runner claims a card, assigns its `run`, sets `running` and clears old output. It creates or
selects an AI conversation and records `chat` before sending the prompt. Success stores validated
output and `done`; failure records `error`, while a stopped or abandoned run leaves `interrupted`.
Instructions and positions remain unchanged. Never simulate these writes through a card patch.

A chain stops when its successor is absent, archived, incomplete, empty of work, pinned to another
runner, or already played by that run. When another run is playing a successor, arrivals from an
exclusive gateway wait for the card to become available. Other chains stop there. A runner pin
is not an automatic cross-machine dispatch. Read current cards and runner notices to distinguish these outcomes.
