---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-29
tags: ["hybridflow", "worker", "status"]
triggers: ["task-status", "agent-reported completion", "blocked card", "successor execution"]
supersedes: ["00040"]
---

# 00078 — AI tasks report their completion status in the final reply.

## Context and Problem Statement

The task's agent can discover a dependency or a failure while working. The runner needs a way
to receive that outcome in the same reply that explains it and apply it under the task's run claim.

## Considered Options

- Have the agent call an API to set its task status.
- Read the task status from a fenced block in the final reply.

## Decision Outcome

Read the task status from a fenced block in the final reply. This lets every harness report the
outcome through its existing reply stream while the runner owns completion and succession.
An omitted block means `done`. Only `done` validates structured output, saves workflow values
and allows succession. `blocked` and `error` release the claim and end the run at the task.

`blocked` records an external dependency. A user can set it directly and can make the task
playable again by returning it to `ready`.

## More Information

This decision extends the `blocked` status introduced in [00040](00040-blocked-status.md).
