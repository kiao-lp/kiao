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
| AI, Human, Hybrid, Call, Scheduler, Harness usage | At most one | At most one, in `onSuccess.flowNode` |
| Start or Kiao Ready | None | At most one, in `onSuccess.flowNode` |
| End or Shutdown | At most one | None |
| Parallel gateway | Several | Several, in `onSuccess.flowNodes` |
| Exclusive gateway | Several | Several, in `onSuccess.flowNodes` |
| Limiter | At most one | At most two, in `onSuccess.flowNodes` order |
| Script | At most one | At most one, in `onSuccess.flowNodes`. [Exit-code routing](execution/system-scripts.md) |
| Note, Value, Role | None | None |

Targets must be different cards on the same board. Only links between active cards count,
including branches. [Archiving a card](operations/lifecycle.md) immediately frees its inputs
and outputs. If two active branches need to converge, use a gateway. Batch creation, patches
and link operations enforce these limits. The runner checks the connected component before
Play, restart and resume. A link back to a completed card plays it again. A limiter can send
its first branch around a loop and take its second branch on arrival with no passes left.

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
| `flowNode` | Single successor for tasks, start events and intermediate events. Empty ends the chain. |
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

Call tasks, Schedulers, Harness usage, gateways, scripts, End, Shutdown and manual tasks
end AI conversation continuity. Structured data can cross waits and gateways even with `end` or compaction.

A success link is reached only after completion, including any required export validation.
It is not a condition on the exported verdict: consumers must interpret business results.
An error or interruption prevents normal succession. The runner's retry policy can retry an
error; success links do not provide failure handlers or guaranteed cleanup.

## Human steps

Reaching a non-archived Human or Hybrid task sets it to `todo` and ends the current automatic run.
Dashboard's Work button opens its instructions, criteria and submission editor. Submit completes
the task and offers a Human successor as `todo`. When chat execution is available, Dashboard
also starts a ready, runnable automatic successor if no run already holds it. An exclusive gateway
accepts each submission while earlier arrivals are running. If automatic start is unavailable,
start the successor with Play. Configure the intended successor in advance. Output validation
and preserving earlier results are covered in [structured data](structured-data.md#human-results).

## Call tasks

Use `type: "call"` and set `call.startId` to the ID of a Start or enabled Kiao Ready event
on any board. In a `board_add_cards` batch you can also reference a start by key.

```json
[
  {"key":"entry","type":"start","title":"Receive a request"},
  {"type":"call","body":"Review the release","call":{"startId":"@entry","value":"description","wait":true}}
]
```

Set `call.value` to `none` (default) for no value, `description` for the exact `body` string
or `input` for the incoming value. The called event passes it to its own successor.
The caller's `onSuccess.flowNode` stays on the caller's board and receives its original input.

By default the caller continues when the event succeeds. Set `call.wait` to `true` to
wait for the whole run, including parallel branches. A manual handoff ends its branch.
A suspended branch keeps the caller waiting. A failed launch, or a failed or stopped run
when waiting, prevents local succession. Avoid calls that re-enter an ancestor Call task.

## Start event

Create a card of type `start` and set `onSuccess.flowNode` to the first step. Play the card
from the Dashboard to complete it immediately and start that step. An unlinked Start ends the run.

## Kiao Ready event

To run a chain at each worker startup, create a `kiao-ready` card, set `onSuccess.flowNode`
to the first step and set `enabled: true`. The worker plays the event once when ready, even
if Dashboard is closed. The event prepares the same folders as Start. It stays enabled after
completion. Archived boards and events are skipped. Setting `enabled: false` disables future
starts. Saving the setting never launches a chain.

To restrict startup to one worker, set `settings.runner` to its ID from `runner_list`.
An empty selection allows every worker. Clear the selection with `settings: {}` on the event.
When a copy drops a missing runner ID, it also disables the event.

## End event

Create a card of type `end` as the last step in a chain. To remove a workflow folder created
by Start or Kiao Ready, put End in the same workflow and set `deleteWorkflowFolder: true`. The runner deletes
the directory and its contents when it reaches End and the resolved folder matches the one
created for that workflow. [Workflow folders](reuse/workflows.md)

## Schedulers

Choose either `duration` or `at`. Setting one clears the other. Sending both nonempty fails.
Clearing both leaves the card incomplete.

| Field | Example | Trigger |
| --- | --- | --- |
| `duration` | `1h30m` | Once after a positive delay from Play, using `h`, `m`, `s` or `ms` |
| `at` | `2027-11-20T22:00` | Once at local datetime, immediately if past |
| `at` | `daily 09:00` | Every day |
| `at` | `weekly Fri 16:30` | Every Friday |
| `at` | `monthly 1 09:00` | First day of each month |

Use literal calendar rules with the runner's local 24-hour time. Weekdays are `Mon`, `Tue`,
`Wed`, `Thu`, `Fri`, `Sat` or `Sun`. Month days are 1–31 without leading zeros. A missing
date or time is skipped. A repeated clock time fires once. Only one-time waits accept value
references.

```json
{"title":"Weekly review","type":"scheduler","at":"weekly Fri 16:30","onSuccess":{"flowNode":"review"}}
```

Link the successor and start the Scheduler with Play or through a predecessor. Each
occurrence starts an independent run on the current link, or puts a Human or Hybrid task
back in **To do**. A busy successor skips that occurrence. The Scheduler keeps its run
after the first completion, even when its card shows `done`. The worker restores active
schedules on restart and skips missed occurrences. Stop cancels future triggers and
leaves started branches running. Stop before changing the schedule and play it again.

## Harness usage

Choose an available harness and a limit that account reports. This example waits until the
account has used at most 20% of its five-hour allowance.

```json
{"type":"harness-usage","harnessUsage":{"harness":"codex","windowMinutes":300,"operator":"<=","percent":20}}
```

Send the whole `harnessUsage` object when patching. Use the window duration in minutes
(10080 for seven days), `>=` or `<=` and a whole percentage used from 0 to 100.
The runner checks immediately on each arrival and every 10 minutes while active. It retries
missing or expired readings. The first match forwards the input to the single
`onSuccess.flowNode`. Stop cancels the wait.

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

A chain stops when its successor is absent, archived, incomplete or empty of work.
An assigned successor transfers execution and its input to the selected [runner](execution/runners.md).
Unassigned successors stay there. Read `run_inspect` for progress or a failed transfer.
When another run is playing a successor, arrivals from an exclusive gateway wait for the
card to become available. Other chains stop there.
