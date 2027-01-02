---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-29
tags: ["hybridflow", "worker", "status"]
triggers: ["task-status", "agent-reported completion", "blocked card", "successor execution"]
---

# 00013 — The runner reads task status from the agent's final reply.

## Context and Problem Statement

An agent may finish a turn successfully while its task still depends on missing input
or has failed. The runner holds the claim on that task and controls its successors.
How should an agent report the task's outcome across different harnesses?

## Considered Options

* **A1. Report completion through an API.** Give the agent an operation that accepts the task
  ID and status. Have the service check the active run's claim before applying the update.
* **A2. Report completion in the final reply.** Let the agent include one fenced `task-status`
  block containing `done`, `blocked` or `error`. Have the runner parse it and default to
  `done` if absent.

## Decision Outcome

We chose **A2** because every harness already returns a final reply. The runner can
apply the status under its claim and advance only after `done` and successful validation
of any required output.

See [C-012 — AI task completion](../constraints.md#c-012--ai-task-completion) and the
[structured output contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/structured-task-data.md).
