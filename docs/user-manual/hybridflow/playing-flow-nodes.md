---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Playing flow nodes

[Board guide](README.md) · [Settings](settings.md) · [On success](on-success.md)

The hybridflow-runner in worker owns execution: read the board, send a task prompt, record
status and chat, then follow successors. Dashboard starts named runs, displays reported state
and requests Stop. Closing the board or browser does not stop a run; the runner machine must
remain available.

Multiple runs may execute concurrently, even on one board. A second run cannot take a node
already held by another; a chain reaching it stops and names its owner.

A Ready or Done AI task, Start, Scheduler, Harness usage event, Bitbucket event or limiter
offers Play when its configuration is complete.
Pressing it asks for a run name, prefilled from the start time, such as `Started 4 Sep 13:22`.
That name identifies the run in panels and notices. The active node offers its run's Stop.
Shutdown, parallel gateways and exclusive gateways are reached through chains. Manage their
runs from the **Chain runs** panel.

An interrupted AI task also offers Play. It resumes in the task's existing conversation and moves
back to In progress. If the run is still suspended, Play continues that run with its original name.

## The chain runs panel

The Chain runs tab is available across documents. It lists live and recently ended runs,
with a tree of played, current and anticipated nodes. The service supplies that chain from
the latest board; the panel need not open the board itself. The anticipated tail can change
at every step.

Row actions are always visible on touchscreens. On desktops without touch input, they appear
when you hover over the row or focus one of its buttons.

| Action | Behavior |
| --- | --- |
| Stop | End a live chain after the active agent turn; cancel an idle wait immediately |
| Resume | Play the suspended run's current node again in the same conversation |
| Restart | Restart an ended run from its original node, retaining its name and list position |
| Forget | Remove an ended run; refused while active |

The run name opens its board; its speech bubble opens the current conversation. Ended runs
retain their last reported explanation. The list clears when the worker restarts.

## Prompts, images and synchronization

The prompt uses the description, or the title if no description, plus any success criteria.
A title is not added beside a nonempty description. Complexity and execution settings are not
prompt text. Templates have already been instantiated in the editor. An AI node with no title,
description or criterion cannot play and ends a chain that reaches it.

For a new AI attempt, an unresolved reference in the prompt or task folder makes the card
show **Incomplete** and hides Play. Focus or hover over the marker to see the field and
reference to correct. The runner checks references before claiming the task. If the check
fails when a chain reaches the task, the chain stops there and preserves the task's saved
status and result.

Images linked in the body accompany the first turn as notes giving their actual absolute
paths (`flow_node_images.go`). Markdown images count, as do ordinary links with image
extensions. Use DCMS links to identify images in task descriptions. The preview and runner
use the DCMS root as the base for images, independently of the task's working directory. The
agent receives paths to the original images and can inspect or change them.
Missing images are reported but do not stop execution.

Playing preserves task text and position; output belongs in the conversation. Every step
rereads the board and finds nodes by stable ID. Field-level writes preserve unrelated edits;
Dashboard merges watched revisions while the selected editor stays open. See [board synchronization](../../../exchange/dashboard/docs/plugins/hybridflow/README.md#two-writers-one-board).

The service rechecks eligibility when a run starts. AI needs all four settings and a prompt.
Scheduler needs valid timing. Harness usage needs a harness, a limit, a comparison and a
percentage used. Each Bitbucket event needs its ID and target status.
The runner claims executable flow nodes. Human tasks use Work and offer it again after completion.
Note, Value and Role are display flow nodes. Shutdown and both gateway types run without an agent
turn. On replay, a completed AI task starts a new conversation and links it before sending the
prompt. The previous conversation stays available in Conversations.

## Stop and resume

**Board Stop ends the chain after the current turn.** It lets agent work finish and record its
result, then starts no successor. It immediately cancels retry delays, usage waits and event waits.

**Chat Stop interrupts the turn and suspends the chain.** The node becomes `interrupted`; the
run retains its node and chat for resumption. The next message in that conversation asks once
whether to continue the board. Yes uses that message as the task's new turn and resumes the
chain; No releases the run and leaves an ordinary conversation. The runs panel also offers
Resume. An aborted turn caused by Chat Stop keeps this behavior rather than entering retries.

## Errors and retries

**Progress messages stay in the conversation** even when the agent fails. Open **Chain runs**
for the reason the chain stopped and the task conversation for the agent's diagnostic.
A failed turn publishes no output or workflow changes and starts no successor, including
**Shutdown**. A successful final reply can omit the task status and still complete the task.

| Failure | Response |
| --- | --- |
| Overloaded API or dropped connection | Wait 20 minutes and retry the same task in the same chat, up to three retries |
| Usage limit | Wait for the reset and resume interrupted work; see below |
| Login, credit, excessive prompt, unavailable model or unknown error | Mark error and stop |
| Agent reports a final failure or exits unsuccessfully without a known temporary cause | Mark error and stop, even after progress |
| Connection recovers and the agent finishes successfully | Accept the final reply |
| Quiet reply with clean exit | Accept normally |

During retry waits the UI shows a clock and retry time. After four failed attempts in total,
the run stops and reports the failure.

## Permission and capability integration

Playback uses the task's explicit agent, effort, folder and permission. Available options are
per harness; a withdrawn mode is absent from the selector. For harnesses offering these modes:

| Mode | Tool call behavior |
| --- | --- |
| `manual` | Wait for approval of every call |
| `manualLive` | Display the call and allow it when the live countdown expires unless denied |
| `auto` | Let Claude Code or Codex review eligible tool requests automatically |
| `bypassPermissions` | Execute without approval prompts |

The service owns the live countdown even without a connected browser.
`manualLiveCountdownSeconds` in `.kiao-config/conversations.json` defaults to 10 seconds;
the panel displays that deadline and allows Deny.

Hybridflow uses one socket for conversations and chain runs. `chatEnabled` controls Play,
conversation navigation and the Chain runs tab. The board uses `tags.ui` for its tag controls.
[Capabilities](../../../exchange/dashboard/src/kit/capabilities/index.ts)

## Waiting for a usage limit

An AI task that exhausts its allowance pauses until the provider resets the limit. To choose
your own threshold before starting a task, add a [Harness usage event](flow-node-types.md).

Reset detection supports an epoch, a CLI's zoned local reset time, an ISO timestamp, and API
`retry-after` durations or HTTP dates. The run waits until the reset **plus one minute**.
A bare limit notice uses account quota: all exhausted windows must reopen; near-full windows
are a fallback if none reports exhaustion. Expired resets are ignored and monthly windows
are supported. Without a usable reset, the wait is 20 minutes.

The persisted node status is `waiting-refresh`; the run reports `refreshing`. Stop cancels
the wait and leaves the node `interrupted`. Cards, usage gauges and conversation notices show
full local datetimes in the browser's locale and timezone, including today. Gauges show the
provider reset; cards show the resume time with its extra minute.

After waiting, the runner sends:

> You have been interrupted, please resume cleanly

It does not resend the task or image notes, because the conversation already holds the work
and attachments. That resumed turn supplies the task's answer. Repeated limits remain bounded
by four attempts in total.

## Structured data

An AI task's **Output type** selects a JSON Schema value from any board. The prompt requests
matching JSON in exactly one fenced `output` block in the final message. A missing or invalid
export marks the task as error and stops the chain; the **Flow node** panel shows the last export in its
**Result** tab. A typed result displays its field names and selected answers. Use **JSON**
to inspect the saved data.

In a Human task with an **Output type**, fill in the form in **Work** and select **Submit**.
If an answer needs attention, the message beside the field explains what to enter.
The task advances after a valid submission is saved.

A successor can use `{{input}}` for the entire export or `{{input.message}}` for a field.
Nested paths and numeric array indices work. Saved fields retain their references. Data passes
independently of chat handoff, through Scheduler, Harness usage and Bitbucket waits and through
the branch selected by an exclusive gateway. A parallel gateway with several incoming branches
passes an array of results in board order when at least one branch has a result. Read it with
placeholders such as `{{input.0.message}}`.
[Fields that accept value references](flow-node-types.md)

## Shared workflow values

Flow nodes in the same workflow can share values across separate plays. The workflow's name and ID
are available as `{{workflow.name}}` and `{{workflow.id}}`.

Click the workflow rectangle to open the **Workflow** panel and edit **Values**. Typed
values open as a form. Edits save automatically. [Workflow values](workflows.md)

Put a fenced block in an AI task description to set a field for that task. An agent can set or
replace a field by including the same kind of block in its final reply.

````markdown
```currentWokflow.message
how are you?
```
````

Choose which values an AI task receives by referencing them in its description, title fallback
or success criteria. Use `{{workflow.message}}` for one field, a dotted path for a nested
value or `{{workflow}}` for the whole object. Human tasks display referenced values in
the Work panel, and Notes and workflow names display them on the canvas. An exclusive gateway
can use `{{workflow.message}}` as a CEL operand or access it directly as `workflow.message`.

Each block sets one field. Plain text is stored as a string and valid JSON is stored as its JSON
type. Names and IDs follow the workflow and are read-only.

An AI task sees its description's assignments before it starts. Its successful completion saves
the changes for other tasks, including any values from the final reply. When both set the same
field, the reply wins. Human tasks and Notes display missing values as unresolved references.
