---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Playing a board

← [worker wire protocol](/docs/solution-design/protocol.md) · assumes [conversations](conversations.md) and [socket frames](socket-frames.md).

Dashboard requests a run name at Play and shows finished runs until restart or removal.

Check the [runner routes](/operation/worker/internal/hybridflow-runner/http/routes.go)
for methods and paths. The client defines [run snapshots](/reference/kiao-worker/src/harness-types.ts),
[execution profiles](/reference/kiao-worker/src/container-profile-types.ts) and
[terminal sessions](/reference/kiao-worker/src/terminal-types.ts).

## Execution profiles and terminals

`GET /hybridflow-runner/container-profiles` lists IDs. Use `?harness=codex` to limit
choices to profiles declaring the inference grant, or `?view=details` for owner
configuration. Duplicate IDs return `409`. Supply the quoted revision as `If-Match`
when replacing or deleting a profile or opening a terminal on it.

Profile management and profile terminal creation require owner configuration access. The worker validates the same profile fields it loads for execution and atomically replaces its local profile document. A validation failure returns `400` with `{ field, error }`. Mount errors identify the field, for example `mounts.0.target`. Updates, deletions and profile terminal creation return `428` without a revision, `412` for a stale revision and `404` for an ID that has been removed.

For a profiled System Script or Codex AI card, Dashboard uses the profile-specific Play URL. Older workers cannot dispatch that action. The runner returns `409` if the saved selection differs. The store requires a profile-capable runner to claim that card, and the runner takes the script and profile from the claimed row. A missing profile or engine fails the attempt. The store requires `X-Kiao-Container-Agents: 1` for an AI card with a profile. The V067 script capability alone cannot claim it. Cards with an empty profile run on the worker host. [Execution profiles](/operation/worker/docs/configuration.md)

A script terminal identifies its board, flow node and run. Each attempt has a distinct terminal ID,
even after a restart of the same chain run. Its revision increases when its metadata changes.
The terminal result records the script's exit code, failure, timeout or interruption.
A standalone terminal has result `shell` and empty board, flow node and run IDs. Its shell starts on creation.
The profile terminal uses the selected revision and the System Script folder and mount rules.
An empty `folder` uses the DCMS root and starts the shell at the target of a `/` mount if present.
A launch failure returns `422` with the cause before publishing a terminal.
Dashboard attaches to the terminal through the runner socket. [Socket frames](socket-frames.md)

Terminal listings include archived sessions, newest first. Deleting a terminal
with an active script or shell returns `409`. Use the run's `script-logs` endpoint
to find the terminal associated with each local attempt. Delegated attempts expose the log on the origin.

## Runner delegation

`settings.runner` is a registered ID on Start, Kiao Ready, Scheduler, Script or AI.
Resolve it on Play and before every step. The receiving worker owns the public run and
executes the first unassigned card. An unassigned successor stays with its predecessor.
Automatic Kiao Ready discovery filters locally so only the selected worker initiates it.

Workers share one store and its service credential. Only authenticated services may POST
to `/runner-relay/v1/{runner}/send`, `receive` and `reply/{ticket}`, including in debug mode.
The store pairs open requests for that ID in memory. A receive consumes one message.
The ticket expires when the sender disconnects or times out. The store never requeues it.
[Worker messages](/operation/worker/internal/hybridflow-runner/playback/state/delegation.go)
define `start`, `inspect`, `stop` and `resume`. An initial refusal, unknown version or
unavailable receiver ends delegation. After ambiguous delivery, inspect the same remote ID.
Only inspection and Stop can be repeated. A prolonged outage leaves the outcome uncertain.

The target validates its identity and the saved assignment, reads the board and claims the
card with its own `runnerId`. The store validates the assignment under the claim lock.
Send the board and card IDs, owner name, trail, activation input and Call context.
Resolve source, permissions, profiles, folders, credentials and agents on the target.
A captured arrival without output differs from an arrival that reads the board.
On a new assignment the target returns the next card, runner and captured input to the
origin, which continues locally or delegates again. A failed step never advances.

`runnerId` on a run identifies the current or last named worker. `remoteRunId` identifies
the delegated execution. The origin mirrors state, progress, ending and masked script logs
under the public ID. Each script attempt carries its executing `runnerId` when named.
A terminal ID or conversation refers to local worker state. Never forward turn credentials
or open a foreign terminal ID on the origin. [Worker implementation](/operation/worker/docs/playing-board.md)

## Playback

Use `/hybridflow-runner/chain-runs` for playback. Keep the `workflow-runs` alias
for existing HTTP clients.

Dashboard sets `afterPredecessor` when a Human or Hybrid task submission starts its successor. An exclusive arrival can supply `predecessorId` to select the completed predecessor whose output triggers its route. A read-only card check compiles every CEL route, optionally selects the first matching successor with sample input, resolves text in the card context and checks a supplied output against its contract. An automatic
arrival at a previously completed parallel gateway waits for every incoming branch to complete again. An explicit
Play or Restart can use the current completed inputs.

Read `GET /hybridflow-runner/chain-runs` **once** at startup. Use the list in
`hello` on connection and replace it on each `chainRun` frame. Both carry the
whole list, oldest first, so a tab can join mid-run without polling.

**A flow node is played by one run.** `play` refuses (`409`) a flow node another run is holding, naming that
run, and a chain walking into one ends there and says the same thing: two turns would file two
answers under one flow node, and the second would be written over the first. Nothing else about a
second run is refused, and starting one stops nothing. The marks themselves never collide: each is
a named operation on one flow node and one field of it, so two runs marking two flow nodes of one board never
queue behind each other.

An empty `name` is named by the service after the moment the run starts — the box a client offers is
prefilled with the same sentence, so clearing it is not a way of having no name.

`play` names the board by its handle — the slug the browser has it open at — and refuses (`503`)
where no hybridflow-store is configured, (`404`) a board the store does not hold, and (`404`) a
flow node the board does not hold. An *AI* flow node requires `agent`, `effort`, `permission` and
`folder` settings. The runner resolves harness and model settings from the agent's publication
and the task's selection. Legacy flow nodes may name a harness directly and supply `model`.
The `agent` setting is required in both forms.
A person completes a *Human* or *Hybrid* task. *Note*, *Value* and *Role* are display flow nodes.

*Start* and *Kiao Ready* prepare the context folders. Both have no predecessor and at most one
successor. Only `kiao-ready` accepts the boolean `enabled`, which defaults to false.
Once per worker startup, the runner discovers enabled events on live boards through
`GET /search?kind=card&type=kiao-ready`. It waits for the configured store, skips archived
events and starts eligible events through Play without a browser. A nonempty `settings.runner`
requires an exact match with the worker's current runner ID. Otherwise every worker qualifies,
including unnamed workers. The worker supplies its ID in `runnerId` on the play request.
The store checks activation and runner selection under the claim lock. When a paste or import
drops an unknown runner ID, it also disables the event. An enabled event can start from
`ready` or `error`.
A successful run leaves the event enabled for the next startup.

A *Call* task (`type: "call"`) has one optional local successor and a separate `call` object.

| Field | Meaning |
| --- | --- |
| `startId` | Global ID of a Start or Kiao Ready event. Required to play. |
| `value` | `none` (default) clears the event output, `description` sends the literal `body` string, `input` sends the input of this activation. |
| `wait` | `false` (default) continues after the event succeeds. `true` continues after the called chain succeeds. |

Dashboard lists events on active boards through `GET /search?kind=card` filtered by type.
The worker resolves `GET /flow-nodes/{id}/board` when playing the task, then plays the
event as the same owner, following the event's runner assignment. The ordinary Kiao Ready checks still apply.
The event keeps its own context and has no incoming link. A failed launch fails the Call task.

A waiting call includes parallel branches and stays active across suspension. Handing work
to a manual task ends that branch. An error or stop in the called chain fails a waiting call.
Stopping the caller releases its claim and leaves the called run independent. A chain cannot
re-enter a Call task that launched it, including through nested calls.

An *End* completes its branch. When `deleteWorkflowFolder` is true, it deletes the folder
that the start event created for its workflow at the current resolved path.
A missing or pre-existing folder requires no cleanup. A resolution or removal failure
marks End `error`.
A *Shutdown* turns the machine off and ends the run. A *Scheduler* waits for its configured
duration or local datetime, or starts its successor on a recurring schedule.
A *parallel gateway* waits for every incoming branch to complete
before starting outgoing branches in parallel. An *exclusive gateway* advances along one linked
successor for each arrival. These control flow nodes execute without an agent turn.

A chain can return to a completed flow node and play it again, including from a forked branch.
Each arrival follows the usual claim rules. A *Harness usage* event checks current quota
on each arrival and forwards the input when the threshold is met.

When a run reaches a Scheduler after a worker restart, it can release an old claim
to `ready` if the run is absent from the registry and its log belongs to this worker.
The store guards that release with the old run ID. The new activation resolves a
one-time wait afresh.

A Scheduler accepts at most one nonempty timing field. `duration` and a local datetime
`at` (`YYYY-MM-DDTHH:mm`) are one-time waits and can use value references. A recurring
`at` is one of these literals on the runner's local clock.

| Form | Allowed day | Example |
| --- | --- | --- |
| `daily HH:mm` | Every day | `daily 08:00` |
| `weekly Ddd HH:mm` | `Mon`, `Tue`, `Wed`, `Thu`, `Fri`, `Sat`, `Sun` | `weekly Fri 16:30` |
| `monthly D HH:mm` | 1–31 without a leading zero | `monthly 31 09:00` |

Use two-digit hours 00–23 and minutes 00–59. Dashboard, worker and store check the
[shared calendar cases](/testdata/hybridflow/schedules.json). The runner selects the next
future date, skips nonexistent dates and times and fires once on a repeated local hour.
The `scheduled` run reports its next deadline in `retryAt` (Unix milliseconds).

For each occurrence the worker sends `POST …/played` with `run`, `status: "done"`, the
original input as `output` and the unchanged rule as `repeatAt`. The store checks the
holder, active Scheduler, rule and status atomically. It records the occurrence as
`running → ready`, with a preceding `ready → running` transition on subsequent firings.
Completion advances the sequence and keeps the claim. The worker reads the current link and
forks a run or sets a manual task to
`todo`. A busy successor or unavailable store skips this trigger. Stop releases the
claim with `ready` and no `repeatAt`.
Only the worker that saved the activation restores it. It skips missed triggers.

Each runner checks that the selected harness is available locally and supports the requested
permission mode. It refuses Play with a message identifying the unavailable harness or mode.
At creation, the task conversation captures the agent publication and selected harness.

Replay of a completed non-repeatable AI task replaces its primary link. Each new play of
a repeatable AI task creates a secondary conversation, or uses a fresh fork on a
`continue` handoff. The runner links it through `PATCH` with `executionChat` and `run`
under the node's claim before sending the turn. The board response exposes that link as
`executionChat` while it remains secondary. An explicit resume uses the conversation of
the suspended execution.

A stopped run stays in the list
with `ended`, `endedAt` and its last message. The current turn can still be interrupted
from its conversation.

`resume` picks up a suspended run on the interrupted task and marks it running. With
`startTurn: true`, it starts a continuation turn immediately. Otherwise it waits up to 30 seconds
for a separate turn before starting one itself. A stale run or a changed task or conversation
returns `409`.

**Resume from Chat.** A run snapshot sets `canResumeWithPrompt` for a suspended task or
an ended run that recorded `error` on its own AI task and execution conversation. Dashboard
offers the choice in that conversation. Accepting sends a [socket prompt](socket-frames.md)
with `resumeRunId`. The worker uses the message as the next turn of the same task and
advances only on success. Declining calls `stop` and sends an ordinary prompt. For a failed
task this clears the offer and keeps the failure in the run log and on the board.
Board Stop, `blocked` and successful completion leave no offer.

Only a new chat prompt can retry a failed task. The worker sends its execution conversation
ID as `resumeFailedChat` on `POST /boards/{handle}/flow-nodes/{id}/play`. The store checks
the AI task's `error` status and conversation under the claim lock. A repeat of the same
held claim is idempotent. Ordinary Play and arrivals from a predecessor cannot claim a failed AI task.

`restart` (`409` while the run is still playing) plays an ended run again **from the flow node it was
started on**, keeping its id, its name and its place in the list; the trail is dropped and the chain
followed afresh. An interrupted non-repeatable AI task resumes in its conversation
if it is the starting flow node.
`forget` takes an ended run off the list, and is refused (`409`) while it is playing. Twenty ended
runs are kept, in memory only, oldest evicted first.

**A usage limit is waited out on the clock its own notice names.** `Claude AI usage limit
reached|1750000000`, `You've hit your session limit · resets 7:10pm (Europe/Paris)` and a `429`'s
`retry-after` each say when the window reopens; the run waits until that moment plus a minute,
reports itself as `refreshing` with `retryAt` set to it — hours off as often as not, where the fixed
twenty minutes of `waiting` would spend all four tries inside the first hour — and marks the flow
node `waiting-refresh` in the document. What it sends when the limit lifts is not the flow node
again but `You have been interrupted, please resume cleanly`: the turn that met the limit had
usually been working, its conversation holds all of it, and the answer to that word is filed under
the flow node.

**Where the notice names no moment, the runner checks the harness's quota.** `codex exec` never names one
— it reports a `429` and stops — and a bare `429` from either CLI says nothing about when it lifts.
The run reads usage for the harness's account and waits for the last exhausted window to reopen.
Only when none reports exhaustion does it use the soonest window at least 95% spent.
Expired observations and resets beyond the 32-day sanity bound are ignored. With no usable
notice or quota window, it waits twenty minutes.

**Check the turn outcome before reading the final reply.** Chat Stop suspends the task.
Otherwise, a nonzero exit or a terminal `failed` verdict overrides any progress, form, status
or export. Codex reports `turn.failed` separately from recoverable `error` events. Claude's last
`result` before settlement can report `is_error`. Both can fail with exit code zero.
The transcript retains the original blocks, `exitCode`, `terminal` and `endReason`.

Temporary faults and usage limits follow the retry rules above. A successful final answer
after reconnection can complete the task. A permanent failure or exhausted retries mark the
task `error` and end the run before output, workflow updates or any successor, including
Shutdown. Only a successful turn can open a [form](conversation-forms.md) or default to
`done` when the final reply omits `task-status`.

The store records a successful repeatable node as `ready` and a successful non-repeatable
node as `done`. Both record a completion sequence with the result. For a repeatable node,
`ready` with a positive `completion` denotes a completed result. Gateways and input
resolution use that result as they use a `done` predecessor's result. Releasing an
unfinished automatic node returns it to `ready` without a completion.

A run updates flow nodes through the hybridflow-store client, using named operations on each flow node.
The spool retains pending updates while the upstream is unavailable. Each update bumps
`documentAt` on the run so clients know to refresh their view.

**A flow node's images travel with it.** A body is markdown, so a picture in one is a file of the
store it links — a screenshot pasted into the flow node and saved beside the board, or an image
dragged in from the file tree. The prompt is text on a pipe, so the run resolves those links and
appends a note naming each file's absolute path, the way an attachment is named:

```
---
The message above links these images, files of the store. Read them with the Read tool — the paths
are absolute, so use them as written:
- /srv/store/backlog/shot.png (image/png, 84213 bytes)
---
```

The links resolve from the **DCMS root**, independently of the turn's working directory. Every
markdown image counts, and a plain markdown link counts when its extension says it is a picture: a
file dropped in from the tree arrives as a link, and it is still a screenshot. `https://` and `data:`
targets are left alone, so is anything inside a fenced code block, and at most ten files are handed
over — the attachment cap, for the same reason.

Nothing is copied anywhere: the file is named where the store really keeps it, because the turn is
working in that store and may have to change the picture as well as look at it. A link that resolves
to nothing does **not** refuse the turn the way a missing attachment does — a dead link is a mistake
in a document somebody is still writing, not a file the user just handed over — so the flow node is
played as it stands and a `warning` notice says which image the turn was never given.

## Require Hybridflow for an AI card

Set `settings.extra.requireHybridflow` to the string `"true"` on an AI card whose work
needs the `kiao-hybridflow` tools. An omitted setting or `"false"` keeps Hybridflow optional.
Use a host execution profile and give the published agent the `kiao-hybridflow` MCP server.

To update an existing card, read it through `GET /hybridflow-runner/boards/{handle}/flow-nodes/{id}`.
Set the new key in the returned `settings.extra` and send the **whole settings object** in
`PATCH` to the same URL with `If-Match` set to the revision from the read.

Before playing or resuming the card, the runner verifies the MCP transport and reads one
page from the store through the worker. A failed check ends the attempt before the model starts.
The card can be played again after access is restored. Card tests use isolated credentials
that deny Hybridflow access. Verify a card that requires Hybridflow by playing it on a test board.
See the [worker check and refusal codes](/operation/worker/docs/playing-board.md#required-hybridflow).
