---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-09-17
tags: ["hybridflow", "board", "canvas", "format", "dashboard", "hybridflow-store", "worker"]
triggers: ["column", "backlog", "rank", "move route", "canvas", "fractional rank", "three faces", "board format", "column order", "task identity", "paste board", "clipboard", "nextColumnTitle", "board_column", "flow_node.column_id", "flow_node.rank", "/boards/{handle}/columns", "/boards/{handle}/flow-nodes/move", "V010", "spot"]
supersedes: []
superseded_by: []
---

# 00024 — Boards are one canvas; columns and backlog removed.

## Context and Problem Statement

Execution follows successor links, while columns provide filing rather than queue state
or order. Three board faces obscure chains; a backlog merely represents an unfiled card.

## Considered Options

* Present one canvas and remove column and backlog state.
* Keep column filing, fractional ranks and the board's multiple faces.

## Decision Outcome

Chosen option: "Present one canvas and remove column and backlog state", because the canvas
shows chains and the runner already finds nodes by ID and follows their links.

See [Board synchronization and identity](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md), [Dashboard canvas](/exchange/dashboard/docs/solution-design/plugins/hybridflow/board-ui.md) for the working rule.
