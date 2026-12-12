---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-29
tags: ["hybridflow", "worker", "status"]
triggers: ["task-status", "agent-reported completion", "blocked card", "successor execution"]
supersedes: ["00022"]
---

# 00046 — AI tasks report their completion status in the final reply.

## Context and Problem Statement

The task's agent can discover a dependency or a failure while working. The runner needs a way
to receive that outcome in the same reply that explains it and apply it under the task's run claim.

## Considered Options

- Have the agent call an API to set its task status.
- Read the task status from a fenced block in the final reply.

## Decision Outcome

Read the task status from a fenced block in the final reply. Each harness can use its reply stream while the runner controls completion and succession.

See [Task status contract](/agentic-resources/skill-hybridflow/references/execution/runs.md), [Structured task completion](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/structured-task-data.md) for the working rule.

Supersedes [ADR 00022](00022-blocked-status.md).
