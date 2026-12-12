---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-09-17
tags: ["hybridflow", "rename", "board", "hybridflow-store", "worker", "dashboard"]
triggers: ["task vs flow node", "Shutdown", "Scheduler", "Human card", "task-templates", "clipboard kind", "wire break", "flow_node", "/boards/{handle}/flow-nodes", "flowNodes", "flowNodeId", "docTypeVersion 3", "V009", "V011", "V013", "${taskDescription}", "${taskTitle}"]
supersedes: []
superseded_by: []
---

# 00023 — Board cards are flow nodes on every layer.

## Context and Problem Statement

A board is a graph whose successor links run across columns, not a task queue.
The inherited `.tasks.md` terminology calls every card work, including Shutdown,
Scheduler and Human cards waiting on someone.

## Considered Options

* Name every board card a flow node and reserve task for work-bearing nodes.
* Keep calling all cards tasks.
* Read both old and new names through a compatibility layer.

## Decision Outcome

Chosen option: "Name every board card a flow node and reserve task for work-bearing nodes",
because the graph needs a common name for all kinds and a distinct name for AI or Human work.

See [Hybridflow concepts](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/concepts.md), [Store schema](/operation/hybridflow-store/docs/solution-design/schema.md) for the working rule.
