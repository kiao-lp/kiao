---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Flow node types

[Board guide](README.md)

The canvas creates the node kinds below. To change a task's type, open its card menu
and choose **Convert**. For data passed between nodes, see [input and output types](playing-flow-nodes.md).

| Type | Purpose | Main fields |
| --- | --- | --- |
| AI | Work performed by an agent | Description, criteria, settings, chat, successor and chat handoff |
| Human | Work performed by a person | Description, criteria, optional assignee, folder and successor |
| Hybrid | Work involving a person and AI agents, completed manually | Same fields as Human |
| Call | Start a chain on this board or another board | Start event, value to pass, wait option and local successor |
| [Script](#script) | Run shell, Python or Node.js code | Runner, script type, source, execution profile, timeout and exit codes for one optional successor |
| Start | Begin a chain run | Runner, one optional successor, no predecessor |
| Kiao Ready | Begin a chain at each worker startup | Runner, enable checkbox, one optional successor, no predecessor |
| End | Complete a chain run | **Delete workflow folder**, one optional predecessor |
| Shutdown | End execution by shutting down the runner machine | Optional input type, no successor |
| Scheduler | Start a step once or repeatedly | Runner, duration, local date and time or recurrence, successor |
| Harness usage | Wait for an account usage threshold | Harness, limit, comparison, percentage used, successor |
| Parallel gateway | Wait for all incoming branches and start outgoing branches in parallel | Successor list |
| Exclusive gateway | Continue on each arrival or choose a branch with CEL | Linked successors and optional CEL routes |
| Limiter | Choose a branch according to whether any passes are left | Maximum passes, remaining passes, **Passes left** successor and optional **No passes left** successor |
| Note | Display Markdown on the canvas | `note`; no execution or successor |
| Value | Hold JSON, optionally typed by a schema value | `value`, `valueType`; no execution or successor |
| Role | Define a role and who fills it | Name, `roleId`, `description` and `people` |

Choose **New Hybrid task** in the canvas menu. On the card and in the menus, a vertical line
separates the left half of a person from the right half of a robot in a single icon.
The **Work** panel shows the instructions and accepts the result, as it does for a Human
task. The API identifies the card as `hybrid`.

## Value references in node fields

Use `{{input.field}}` for a predecessor's output, `{{workflow.field}}` for a shared
workflow value and `{{role.ID}}` for the people in a Role flow node. A field can combine literal text
and references, for example
`workspace/repository#{{input.pullRequestId}}`. The editor saves the expression as written.
Card titles on the canvas show available values and retain unresolved references.

| Type | Fields that read references |
| --- | --- |
| AI | Description, success criteria, task folder and title when it supplies the prompt |
| Human and Hybrid | Title, description and success criteria in the Work panel, and the task folder |
| Script | Task folder and environment variable values. The interpreter receives the source as written. |
| Scheduler | Duration and local date and time |
| Exclusive gateway | CEL route conditions |
| Note | Markdown showing shared workflow values and role references |

For a date time reference, choose **Date time from a value** under **Schedule mode**. The runner
validates the resulting value when the flow node runs. A missing reference or invalid result in
an execution field stops the chain. Human instructions and Notes show unresolved references.
A continued AI conversation requires the resolved directory to match the source conversation.

## Role flow nodes

Choose **New Role** on the canvas. Enter the name displayed below the actor symbol and a **Role ID**.
Use **Description** for an optional short summary. Enter one person per line in **People** using
plain text such as `"Alex Rivera" <alex@example.com>`.
Role flow nodes provide board-wide data for reference expressions.

A role is available across its board. The ID is case-sensitive, unique among active Role flow nodes,
and can contain letters A–Z, digits, underscores and hyphens. For the ID `reviewers`,
`{{role.reviewers}}` inserts the people in their saved order, separated by commas. An empty
people list inserts an empty string. In CEL, use bracket notation for an ID such as
`role['release-reviewers']`. A cloned Role flow node keeps its description and people and starts with a blank ID.
Pasting a Role flow node requires its ID to be available on the destination board.

## Type conversion and compatibility

The type controls visible fields and normalization. Converting away from AI removes turn
settings, resets transition to `end` and clears compaction. The [runner](playing-flow-nodes.md)
stays selected when the new type supports it. Converting away from a
task also removes folder. End, Shutdown and display nodes lose successors. Parallel gateways,
exclusive gateways and limiters store branches in `onSuccess.flowNodes`. Scripts store
their single successor in the same field. Stored conversations are kept as history even when
the new type hides them.

Converting a flow node to AI retains an explicit agent selection. Choose any missing agent, effort,
permission and folder in its [settings](settings.md). Canvas creation asks for the agent.

Legacy input with no recognized type infers AI from an agent or model, otherwise Human. Human
is omitted on write. This reading rule is independent of canvas creation's AI default
(`NEW_FLOW_NODE_TYPE`); it must not convert older manual work into agent work.

## The Call task

Choose **New Call task** on the canvas. In **Spec**, search **Start event** by board or
event name. Select a Start or an enabled Kiao Ready event. It can be on another board.
Renaming the event or moving its workflow keeps the selection.

Under **Value to pass**, choose what the event sends to its first step.

| Choice | Value |
| --- | --- |
| **No value** (default) | Clears any output from a previous start. |
| **Task description** | Sends the description as a string, exactly as written. |
| **Predecessor output** | Forwards the incoming value, including objects and lists. An absent input sends no value. |

Leave **Wait for the called chain** clear to continue as soon as the start event succeeds.
Select it to wait for the called run and all its parallel branches to finish successfully.
A suspended run keeps the caller waiting. As in any run, handing work to a Human or Hybrid
task ends the automatic branch when the task reaches **To do**.

If the event cannot start, the Call task fails. With waiting enabled, stopping the called
run or encountering an error also stops the caller before its successor. Stopping the
caller leaves the other run independent. The local successor always receives the Call
task's original input. The value selected above goes only to the called event.

## The Start event

Choose **New Start** on the canvas and link the first step under **On success**. Press **Play** on
the Start event to prepare any configured workflow files and hand execution to the linked step.
With no successor, the run ends at Start. The API type is `start`.
[Workflow guide](workflows.md)

## The Kiao Ready event

Choose **New Kiao Ready** on the canvas. Link the first step under **On success** and check
**Enable Kiao Ready** in the event panel. The box starts unchecked. A dashed circle with a
crossed-out lightning bolt means disabled. A solid circle with a filled bolt means enabled.

Choose **Runner** to start the chain on one machine. Clear the selection to restore
**All runners**, the default. Each worker using this board can then start the chain,
including a worker without a runner ID. If you copy the event to a store without the
selected runner, the copy starts disabled.

At startup, each eligible worker plays the enabled event once when it can run chains.
Dashboard can stay closed. Like Start, the event prepares the context folders and runs its successor.
The event stays enabled after **Done**. If preparation fails or the worker stops during
preparation, it tries again at the next startup. Archived events and boards are skipped.

Checking the box saves the setting for the next startup. Use **Play** to test the chain now.
Unchecking the box leaves a running chain alone. The API type is `kiao-ready` and the
checkbox sets the boolean `enabled`.

## The End event

Choose **New End** on the canvas and link the last step to it. In the End panel, select
**Delete workflow folder** to permanently remove the directory that Start or Kiao Ready created for the
same workflow, including its contents. The box is unchecked by default. The runner uses the
workflow folder's resolved path when it reaches End. The API type is `end` and the option
is `deleteWorkflowFolder`. [Workflow folders](workflows.md)

## Script

Choose **New Script** on the canvas. In **Spec**, give the card a title, choose **Script type**
and enter the code in CodeMirror. Changing the type updates syntax highlighting and keeps
the source. Existing scripts open as **System**.

| Script type | Interpreter | Read a variable named `REPORT` |
| --- | --- | --- |
| System | `/bin/sh` | `printf '%s\n' "$REPORT"` |
| Python | `python3` | `import os` then `print(os.environ["REPORT"])` |
| Node.js | `node` | `console.log(process.env.REPORT)` |

**Execution profile** selects the environment that supplies the interpreter and packages.
**Worker host** uses the worker's installation. For a specific Python environment, select a
[profile](../deep-dive/container-profiles.md) whose image contains Python and the required packages.
Use **Task folder** to set the working directory for local imports and relative paths.
It defaults to the DCMS root on the worker. A profile starts in the corresponding mount
or in `/workspace` when no mount covers the root. The timeout defaults to 300 seconds.

Use **Options** to set the successor, exit codes, environment variables and tags.
**Play** starts the card directly. A chain can also activate it.

Each attempt opens in the **Terminal** panel, initially on the right. Standard output and
standard error appear as the script writes them. After the script ends, **Continue in shell**
opens an interactive shell in the original mode. Its commands share a working directory
and environment until you exit. Reloading a [node link](README.md#share-a-board-or-flow-node)
opens **Flow node**. Select **Terminal** to reattach to your shell.
A profiled terminal displays **Log only** when the original profile cannot be applied.
[Configure a container profile](../deep-dive/container-profiles.md)

Use the terminal icon on a card to reopen its latest attempt, or open **Result** and
select an earlier attempt by its run name and time. The **Open task** icon beside the
terminal name returns to the card.

In the **Terminal** tab strip, enable **Board filter** to see the current board’s terminals.
Switch it off to see all sessions. **+** opens an interactive shell in the DCMS root and selects it
in the list of all terminals. **Rename terminal** and **Remove terminal** sit beside the session
picker. **Remove terminal** offers **Cancel**, **Delete** and **Archive**. Deletion is available after
the script and its shell exit. To reopen an archived terminal, select it in the **Archived** group.
**Restore terminal** returns it to the main list.

In **Options**, enter an **Environment variable name**, press Enter or choose **Add variable**,
then supply its value. A value can combine literal text with board and workflow
references such as `{{board.project}}` and `{{workflow.stage}}`. To supply a dedicated script
secret, enter its value in **Tools → Credential Store**, select **Allow Hybridflow scripts to
read this value** and save. Use its reference, for example `{{credential.PROJECT.DEPLOY_TOKEN.secret}}`.
The worker checks the stored grant each time the card runs. A missing or refused value
stops the card before the interpreter starts. The diagnostic identifies the variable and reference.
[Project credentials](../deep-dive/kiao-executable.md)

The card stores the templates. Credential references resolve only in script environment
values. The worker passes the result through the process environment and masks the injected
secrets if they appear verbatim in captured output.

Choose one successor under **On success** or drag from the card's connector to another card.
Connecting a different card replaces the existing link. Drag the connector back onto its own
card to remove the link and its exit-code routes.

In **Exit codes**, select every code that should follow the link. With an empty selection,
exit code `0` follows the linked successor. Otherwise, an unmatched `0` completes the card and
ends the chain, and an unmatched nonzero code marks the card as an error. A completed card
passes its exit code by default, for example `{"exitCode": 7}`.

To **pass a JSON result**, select **Output type** in **Spec** and print one fenced
`output` block to standard output. This Python example sends a revision to the next card.

```python
import json
print("```output", json.dumps({"revision": "abc123"}), "```", sep="\n")
```

In the next script, set an environment variable to `{{input.revision}}`. A gateway can
read `input.revision`. The **Result** tab shows the exported value and the terminal
history. The actual exit code still determines which link to follow.

With an output type, keep standard output within **16 KiB**, including the block.
Send progress to standard error. If the block is missing, the selected schema must
accept the exit-code object. Truncated output and invalid or duplicate blocks stop the
chain. Without an output type, blocks remain ordinary log text.

**Stop** cancels the script and its subprocesses. Reaching the timeout also terminates them
and marks the card as an error. **Script logs** in the run panel shows the result and the
captured standard output and error after each attempt. Play the card again to retry after
an interruption or error.

The API keeps `type: "system-script"` for all three languages. Set `scriptType` to `system` (the
default), `python` or `nodejs`. Supply the source in `script`. The fields `workingFolder`,
`containerProfile` and `timeoutSeconds` override the defaults. The optional `environment`
object maps variable names to value templates. A patch replaces the map and `"environment": {}`
clears it. Each `routes` entry names a linked `flowNode` and uses a decimal string such as `"7"`
as its `condition`.

## The Shutdown flow node

`"type": "shutdown"` has no prompt, settings, folder or successor. It is reached through a
successful chain, so failed or stopped work leaves the machine running.

The runner executes `KIAO_WORKER_SHUTDOWN_COMMAND` when configured. The command-line launcher
can supply it; other deployments may not. The editor keeps the node visible everywhere so
opening a board cannot erase a shutdown configured elsewhere. If the runner cannot perform
the command, the node becomes `error`, not `done`.

## The Scheduler flow node

Select the Scheduler and choose a **Schedule mode**. Set **On success** to the operation
you want to run. For a reminder, link a Human or Hybrid task. Each occurrence puts that
task back in **To do** on the board.

| Schedule mode | When the successor starts |
| --- | --- |
| Fixed duration | Once, after a positive delay such as `1h30m` from Play |
| Date time or Date time from a value | Once, on the selected date and time, or immediately if it has passed |
| Daily | Every day at the chosen time |
| Weekly | Every week on the chosen weekday and time |
| Monthly | Every month on the chosen day and time |

For example, select **Weekly**, **Friday** and **16:30** for a weekly review. Press
**Play** once, or let a preceding step reach the Scheduler. The runner uses its local
clock and keeps the schedule active when you close Dashboard. The runs list shows the
next trigger. **Stop** cancels future triggers and lets work already started finish.
Stop the Scheduler before changing its timing, then press **Play** again.

Each arrival at a one-time Scheduler starts a fresh wait. After a worker restart, the next
arrival can release the old reservation if that worker has the run's log. **Audit log** records
the wait's start and completion or interruption, and each recurring trigger.

A recurring Scheduler skips missed times after a restart and skips a trigger if the
successor is already running. A schedule for the 31st skips shorter months. When the
clocks change, a missing time is skipped and a repeated time triggers only once.

## Harness usage

Choose **New Harness usage** on the canvas. Select a harness, then open **Usage limit** to
see the limits that account reports. Choose `>=` or `<=`, enter a whole percentage from 0 to
100 and set **On success**. Changing the harness clears the selected limit.

For example, **Codex · 5 hours ≤ 20%** starts the next step when the account has used at
most 20% of its five-hour allowance. **7 days ≥ 85%** can send work to a person as the
weekly limit approaches. The percentage measures **usage**, so a lower value means more
capacity remains.

**Play** checks immediately, as does every arrival from a predecessor, including each pass
through a loop. While active, the event checks every 10 minutes. The first match passes its
input to its successor. **Stop** cancels the wait.

The runner retries a failed reading or a missing or expired limit at the next check. If the
selected harness is unavailable on the runner, the event ends in error.

## Gateways and limiter

### Parallel gateway

Choose **New Parallel gateway** and draw links from each incoming branch to it. Select the
outgoing links under **Branches** or add them by dragging the chain knob. The API and board
archives use `gateway` for this type.

```json
{
  "id": "parallel-join",
  "title": "Both done?",
  "type": "gateway",
  "onSuccess": { "flowNodes": ["task-2", "task-3"], "mode": "end" }
}
```

A parallel gateway waits for all incoming branches to complete successfully. It starts a separate
run for each runnable outgoing branch and marks Human successors as **To do**. With no successors,
the run ends there. When a chain reaches a completed parallel gateway again, every incoming branch
must have completed since it last fired. Manage the runs from the **Chain runs** panel.
[Gateway rules](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md#passerelles)

### Exclusive gateway

To join paths that can finish independently, link them to an **Exclusive gateway** with one
successor and an empty route list. Each arrival activates that successor and passes along any
JSON from the predecessor that just completed. If another run is playing the successor, the
arrival waits until it can claim the successor.

For conditional routing, connect the possible successors on the canvas or choose them in
**Linked successors**. Use **Add route** to enter a CEL condition, then choose its linked successor.
Conditions can read `input`, `workflow` and `role` directly in CEL. References can also serve as
typed operands, as in `input.ameliorations.exists(a, a.score > {{workflow.seuil}})` with a numeric
shared value `seuil`. Drag the route handles to set evaluation order.

To name a branch, enter up to **32 characters** in **Branch label** beside its destination
and press Enter or leave the field. For example, label the two exits `yes` and `no`.
The board shows the text near the start of the arrow. Each destination has one label,
even when several conditions lead to it. Clear the field to hide the label.
Labels have no effect on the routing conditions.

The first true condition chooses one branch and passes any incoming JSON to it. Put `true` last
for a default path. Route evaluation needs predecessor JSON, a workflow or a named role on the board.
An invalid condition or no match sets the exclusive gateway to `error`.

### Limiter

Create a **Limiter** and choose a successor for **Passes left**. The **No passes left** successor
is optional. **Maximum passes** starts at one. When passes are available, the limiter follows
**Passes left** and consumes one pass. At zero it follows **No passes left** or completes the
current branch at the limiter if that successor is unset. Set the maximum to zero to use this
exhausted behavior on the first play.

The arrows show which branch applies **before** a pass is consumed. **Passes left** shows
`>0` and **No passes left** shows `0`. Enter a custom label next to either successor or
clear the field to restore its default.

The card shows how many passes are left. Changing the maximum or clicking
**Reset counter** refills the counter to the maximum. You can play the limiter again after
it completes. Each selected branch receives any incoming JSON.
