---
name: hybridflow
description: Find, design, instantiate, lay out and run hybridflow boards, workflows and task chains. Use for Hybridflow links, flow nodes, shell, Python and Node.js scripts, CEL routing, nested contexts, task templates, structured handoffs, agents and runners.
---

# Hybridflow

A board owns flow nodes and workflow groups. A card displays a node on the canvas. Successor links determine execution order. A workflow supplies a context inside its board. The runner reads the stored graph at each step.

Use the `kiao-hybridflow` MCP. These starting points keep task bodies, transcripts and clipboard payloads out of routine calls.

| Task | Start here |
| --- | --- |
| Find reusable work | `hybridflow_search` with words from the user’s request. Board and workflow descriptions are searchable and returned with their IDs. Filter by kind, board, type, status or tag. Follow `nextOffset`. |
| Inspect a graph | `board_get(view="outline")` for links, workflow membership, positions and revisions. Read individual cards and workflows for their configuration. |
| Design a chain | `board_add_cards` accepts a linked batch with local keys. Use `validateOnly` to check it and `compact` for the resulting IDs. [Authoring and revisions](references/operations.md) |
| Copy a board | `board_paste(source="handle")` makes an independent copy with all saved values. Use `board_copy` and `board_paste(clipboard=…)` for portable Dashboard JSON. [Copying](references/reuse/copying.md) |
| Fill a template | `board_instantiate` takes a source handle and a workflow ID, card IDs, a chain root or a new board name. Preview to discover answers and optional sections. [Instantiation](references/reuse/templates.md) |
| Check expressions | `board_check_card` renders chosen text in the real card context, compiles CEL routes and can select a branch using sample input. [Context groups](references/reuse/workflows.md) |
| Test a Script or AI card | `board_put_test` saves examples. Run one with `board_run_test` or repeat and compare them with `board_start_test_campaign` and `board_compare_test_campaigns`. [Card tests](references/execution/card-tests.md) |
| Size and lay out cards | Fit each rectangle to its visible content. Use `board_geometry` to measure or preview sizes, then `board_layout` to place cards with consistent gaps between their edges. [Board geometry](references/geometry.md) |
| Run or diagnose a chain | `run_start`, `run_inspect`, `run_control`. Card execution history identifies the exact agent publication. [Run lifecycle](references/execution/runs.md) |

## Hybridflow links

Use the **link** returned by `hybridflow_search`, `board_list` or `board_get` as the Markdown
destination when referring to a board or flow node. Use the board name or card title as the label.
A board link goes directly in `handle`. Pass a node link as `id` to `board_get_card` or other
single-card tools and omit `handle`. [Examples and identity](references/operations.md)

## Design decisions

Give each task a request, a working folder when needed and an observable completion criterion. Use a separate task when responsibility or required evidence changes. For a decision about an artifact, pass its identity and the verdict to the consumer. An output schema validates the result. A continued AI conversation carries discussion into the next task. [Structured data](references/structured-data.md)

On the canvas, keep short tasks and labels compact. Give a note or diagram enough width for its text and labels to remain legible. Prefer natural height when content can wrap. Reduce unused space inside cards before adjusting the gaps around them. Keep related cards close enough to follow their links and leave room for workflow titles.

| Need | Flow node and constraint |
| --- | --- |
| Prepare context folders and enter a chain | Start has no predecessor and one optional successor. |
| Run a chain after each worker startup | Link a Kiao Ready event to its first step and set `enabled: true`. |
| Finish a chain and optionally remove its working folder | End has one optional predecessor and no successor. |
| Do work | AI uses a published agent. Human and Hybrid tasks are completed manually in Dashboard. Choose Hybrid when the work involves a person and AI agents. Set `assignee` to show who is responsible for a Human or Hybrid task. Each task takes at most one incoming and one outgoing link. |
| Run a script | Choose System, Python or Node.js and an execution profile. Route exit codes to one successor. [Scripts](references/execution/system-scripts.md) |
| Call another chain | Use a Call task with `call.startId` set to a start event on any board. Select `call.value` and set `call.wait` to wait for completion. |
| Wait | Scheduler fires once or daily, weekly or monthly. Harness usage waits for a percentage of an account limit. Each takes a single path. |
| Run independent branches | A parallel gateway (`gateway`) waits for all incoming completions, then starts every live successor. |
| Choose or merge alternatives | `exclusive-gateway` takes the first true CEL route. With one successor and no routes, each incoming arrival continues independently. |
| Limit passes or end the machine's work | A limiter uses its first branch while passes remain. At zero it follows its optional second successor or ends the branch. Shutdown is terminal. |
| Document the board | Note, Value and Role are display nodes. A schema Value supplies a contract. A Role supplies `{{role.ID}}`. |

Links stay on one board and may cross workflow boundaries. Keep a consumer's inputs available across Human steps, waits and joins. A link back to a completed node plays it again. [Connections and operator rules](references/chains.md)

## Other operations

- For writable card fields, statuses, task settings and display geometry, read [Cards](references/cards.md).
- For agent selection and publication, read [Agents](references/execution/agents.md). For runner pins and available settings, read [Runners](references/execution/runners.md).
- For portable JSON or cross-installation transfer, read [Copying](references/reuse/copying.md).
- For archiving and deletion, read [Lifecycle](references/operations/lifecycle.md). For the change cursor and usage totals, read [Observation](references/operations/observation.md).
- For transport failures or HTTP access, read the [endpoint map](references/api-curl.md). After an uncertain write, inspect the state before retrying.
