---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Runs

Use the worker on the machine that should execute the chain. `runner_options` reports its offered harnesses, models, efforts and permissions. An AI runner pin must match that machine.

1. Identify the board handle and the entry card. `board_check_card` reports configuration refusals and output-schema errors. With an exclusive gateway, it compiles every route. Supply `input` and `evaluateRoutes:true` to exercise a branch. Supply `text:["{{context.issue}}", "{{workflowFolder}}"]` to see the resolved strings. Runtime input defaults to the current predecessor result.
2. Call `run_start` with `handle`, card `id` and an optional `name`. Keep the returned run ID. The runner owns the claim, chat and status transitions. When explicitly starting a successor after a Human submission, `predecessorId` identifies that arrival.
3. `run_inspect(id)` returns the current card, state, chat, retry time, played and anticipated cards, and the final explanation in `ending`. A list with `active:true` includes scheduled, queued and suspended runs. Inspect the individual run to distinguish suspension from a scheduled wait.
4. `run_control` takes `id` and `action`. `stop` lets an active AI turn finish, then ends succession. It cancels an idle wait or a running script immediately. Interrupting a chat suspends the chain. `resume` starts a new turn in the suspended chat by default. Use `startTurn:false` when a separate prompt will provide that turn. `restart` replays an ended run from its original card. `forget` removes an ended run from the runner's list.

Use `run_script_logs` with the run `id` to read [script results](system-scripts.md), including stdout and stderr.

For a Human response supplied by the operator, call `board_submit_human` with the card ID, observed revision and `output`. Work accepts a task marked `todo`, `running` or `done`. A task without a schema takes text. A typed task validates the JSON value, including `null`, against its schema before saving. The result names the successor. For an intended handoff, mark a Human successor `todo` or use `run_start` on an executable successor with the completed card's `predecessorId`.

After a timeout on start or restart, inspect the runner before sending another start. A stopped or failed branch can leave a parallel join waiting. Use `board_card_executions` for the agent commit, model and turn, and `board_card_usage` for costs. Execution summaries are paged. Request `detail:true` for the full pinned configuration on that page.

When an AI task needs information, it can end a turn with a single `form` block following the agent briefing. Omit status and exports in that reply. The run waits for the user in the task conversation. Answering or dismissing the form starts the next turn there.

An AI task reports its outcome in its final reply with one fenced `task-status` block containing `done`, `blocked` or `error`. Omission defaults to `done`. Only successful tasks commit configured outputs and workflow updates and advance the chain. [Output contract](../structured-data.md)
