---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-29
tags: ["hybridflow", "worker", "status"]
triggers: ["task-status", "agent-reported completion", "blocked card", "successor execution"]
---

# 00019 — AI tasks report their completion status in the final reply.

## Context and Problem Statement

The task's agent can discover a dependency or a failure while working. The runner needs a way
to receive that outcome in the same reply that explains it and apply it under the task's run claim.

## Considered Options

- Have the agent call an API to set its task status.
- Read the task status from a fenced block in the final reply.

## Decision Outcome

Chosen option: "Read the task status from a fenced block in the final reply", because
every harness can use its reply stream while the runner controls completion and succession.

See [C-012 — AI task completion](../contraintes.md#c-012--ai-task-completion) and the
[structured output contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/structured-task-data.md).
