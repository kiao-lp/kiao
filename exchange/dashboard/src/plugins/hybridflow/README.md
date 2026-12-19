---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Hybridflow

Hybridflow manages boards, conversations and published agents in Dashboard. Boards live in
[hybridflow-store](/operation/hybridflow-store/README.md) and open at `/hybridflow/boards/<slug>`.
Free conversations and AI tasks use the same agent catalogue. The selected harness executes
their turns.

## What it claims

The `/hybridflow/boards` app route opens the movable **Board** panel while the Document tab remains
mounted. It also contributes **Flow node**, **Workflow**, **Boards**, **Conversations** and **Chain runs** tabs.
The **Usage** tab displays the harness quotas and sign-in controls supplied by Hybridflow.
The Tools menu opens **Agentic resources** and **Runners**.
**Agentic resources** lists agents, skills, MCP modules and other packages in separate tabs.
Each card opens the resource editor. Template forms use the Board panel’s stack.
`chatEnabled` controls conversation and task execution.

The bare `/hybridflow/boards` route and Boards tab share a name-sorted list. The open board stays
highlighted while a document URL is active. Row actions appear on hover/focus and remain
visible on touch devices.

## Two writers, one board

A person can edit while the runner updates status and chat. Each gesture applies a pure local
operation and sends a **field-level service call** (`boardOps.ts`, `boardWrites.ts`). Avoid
whole-board replacement: it would discard concurrent work.

`useBoardSync` watches through a request held until the board changes. Incoming state is
three-way merged by stable IDs (`boardMerge.ts`): one-sided field edits survive, and local
values win when both sides changed the same field. The same watch covers writes from the
runner, external agents and other tabs.

The runner rereads the board at each chain step, including prompt, successor and shutdown
choices. A task's description and success criteria form its prompt; complexity is planning
information only. Playing preserves the task text and position and records output in its chat.

## Documentation

- [Hybridflow user guide](/docs/user-manual/hybridflow/README.md)
- [Code map and write rules](README/files.md)
- [Board UI and routing](../../../docs/solution-design/plugins/hybridflow/board-ui.md)
- [Conversations design](../../../docs/solution-design/plugins/hybridflow/conversations.md)
- [Board persistence](/operation/hybridflow-store/docs/solution-design/README.md)
- [Hybridflow concept catalog](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/concepts.md)
