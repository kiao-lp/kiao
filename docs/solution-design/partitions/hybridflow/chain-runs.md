---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Playing a board

← [worker wire protocol](../../protocol.md) · assumes [conversations](../conversations/conversations.md) and [socket frames](../conversations/socket-frames.md).

See the [task lifecycle](/docs/architecture/hybridflow-execution.md) for run identity, exclusivity and succession.
Dashboard requests a run name at Play and shows finished runs until restart or removal.

| Method | Path | Query / body | Response |
|---|---|---|---|
| POST | `/hybridflow-runner/boards/{handle}/flow-nodes/{id}/check` | `{ input?, output?, text?: string[], evaluateRoutes?: boolean }` | `{ type, status, revision, issues, playRefusal?, rendered?, successor?, archived?, outputType? }` |
| GET | `/hybridflow-runner/container-profiles` | — | `string[]` of profile IDs configured on this worker. Optional `?harness=codex` selects profiles declaring the inference grant |
| GET | `/hybridflow-runner/container-profiles?view=details` | — | `{ profiles: { profile, revision }[] }` for owner configuration |
| POST | `/hybridflow-runner/container-profiles` | One profile | `201` with `{ profile, revision }`. Duplicate IDs return `409`. |
| PUT | `/hybridflow-runner/container-profiles/{containerProfile}` | One profile with the same ID and a quoted `If-Match` revision | `{ profile, revision }` |
| DELETE | `/hybridflow-runner/container-profiles/{containerProfile}` | Quoted `If-Match` revision | `204` |
| POST | `/hybridflow-runner/container-profiles/{containerProfile}/terminals` | `{ folder? }` and a quoted `If-Match` revision | `201` with the new interactive profile terminal |
| POST | `/hybridflow-runner/container-profiles/{containerProfile}/play` | Same Play parameters, profile selected in the URL | `{ run }` |
| GET | `/hybridflow-runner/chain-runs` | — | `{ runs: AgentChainRunDto[] }` |
| POST | `/hybridflow-runner/chain-runs/play` | `{ path, flowNodeId, name?, afterPredecessor?, predecessorId?, containerProfile? }` | `{ run }` |
| POST | `/hybridflow-runner/chain-runs/stop` | `{ runId }` | `204` |
| POST | `/hybridflow-runner/chain-runs/resume` | `{ runId, startTurn? }` | `{ run }` |
| POST | `/hybridflow-runner/chain-runs/restart` | `{ runId }` | `{ run }` |
| POST | `/hybridflow-runner/chain-runs/forget` | `{ runId }` | `204` |
| GET | `/hybridflow-runner/chain-runs/{id}/script-logs` | — | `{ scripts: SystemScriptLog[] }` with an optional `terminalId` per attempt |
| GET | `/hybridflow-runner/terminals` | — | `ScriptTerminal[]` including archived sessions, newest first |
| POST | `/hybridflow-runner/terminals` | — | `201` with the new interactive terminal in the DCMS root |
| PATCH | `/hybridflow-runner/terminals/{id}` | `{ title?, archived? }` | Updated `ScriptTerminal` |
| DELETE | `/hybridflow-runner/terminals/{id}` | — | `204` for a closed terminal, `409` while a script or shell is running |

Profile management and profile terminal creation require owner configuration access. The worker validates the same profile fields it loads for execution and atomically replaces its local profile document. A validation failure returns `400` with `{ field, error }`. Mount errors identify the field, for example `mounts.0.target`. Updates, deletions and profile terminal creation return `428` without a revision, `412` for a stale revision and `404` for an ID that has been removed.

For a profiled System Script or Codex AI card, Dashboard uses the profile-specific Play URL. Older workers cannot dispatch that action. The runner returns `409` if the saved selection differs. The store requires a profile-capable runner to claim that card, and the runner takes the script and profile from the claimed row. A missing profile or engine fails the attempt. The store requires `X-Kiao-Container-Agents: 1` for an AI card with a profile. The V067 script capability alone cannot claim it. Cards with an empty profile run on the worker host. [Execution profiles](/operation/worker/docs/configuration.md)

A script terminal identifies its board, flow node and run. Each attempt has a distinct terminal ID,
even after a restart of the same chain run. Its revision increases when its metadata changes.
The terminal result records the script's exit code, failure, timeout or interruption.
A standalone terminal has result `shell` and empty board, flow node and run IDs. Its shell starts on creation.
The profile terminal uses the selected revision and the System Script folder and mount rules.
An empty `folder` uses the DCMS root and starts the shell at the target of a `/` mount if present.
A launch failure returns `422` with the cause before publishing a terminal.
Dashboard attaches to the terminal through the runner socket. [Socket frames](../conversations/socket-frames.md)

The same handlers also serve `/hybridflow-runner/workflow-runs` and its operation paths
as compatibility aliases for HTTP clients.

Dashboard sets `afterPredecessor` when a Human task submission starts its successor. An exclusive arrival can supply `predecessorId` to select the completed predecessor whose output triggers its route. A read-only card check compiles every CEL route, optionally selects the first matching successor with sample input, resolves text in the card context and checks a supplied output against its contract. An automatic
arrival at a Done parallel gateway waits for every incoming branch to complete again. An explicit
Play or Restart can use the current completed inputs.

`GET` is read **once**, at start-up: everything after it arrives as a `chainRun` frame, and `hello`
carries the runs too, so a tab that connects mid-run draws the board correctly without polling. The
list is oldest first, and it is always the *whole* list — a client merging deltas would be a second
place the truth lived.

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
A person completes a *Human* task. *Note*, *Value* and *Role* are display flow nodes.
A *Shutdown* turns the machine off and ends the run. A *Scheduler* waits for its configured
duration or local datetime. A *parallel gateway* waits for every incoming branch to complete
before starting outgoing branches in parallel. An *exclusive gateway* advances along one linked
successor for each arrival. These control flow nodes execute without an agent turn.

Each runner checks that the selected harness is available locally and supports the requested
permission mode. It refuses Play with a message identifying the unavailable harness or mode.
At creation, the task conversation captures the agent publication and selected harness.

Replay updates `chat` to the new primary conversation. A stopped run stays in the list
with `ended`, `endedAt` and its last message. The current turn can still be interrupted
from its conversation.

`resume` picks up a suspended run on the interrupted task and marks it running. With
`startTurn: true`, it starts a continuation turn immediately. Otherwise it waits up to 30 seconds
for a separate turn before starting one itself. A stale run or a changed task or conversation
returns `409`. Dashboard sends a socket prompt with `resumeRunId` to use a specific message as the
task's next turn. The chain continues when that turn succeeds.

`restart` (`409` while the run is still playing) plays an ended run again **from the flow node it was
started on**, keeping its id, its name and its place in the list; the trail is dropped and the chain
followed afresh. An interrupted AI task resumes in its conversation if it is the starting flow node.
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
Shutdown. Only a successful turn can open a [form](../conversations/conversation-forms.md) or default to
`done` when the final reply omits `task-status`.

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
