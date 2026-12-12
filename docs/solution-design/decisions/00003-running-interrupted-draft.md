---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-08-28
tags: ["hybridflow", "status", "board", "worker", "dashboard"]
triggers: ["card status", "running card", "stopped turn", "draft", "Play missing", "stale running", "running", "interrupted"]
supersedes: []
superseded_by: []
---

# 00003 — Tasks add running, interrupted, draft; only ready plays.

## Context and Problem Statement

A socket-driven spinner exposes running work only in the initiating tab. Marking a stopped
turn `done` implies completion, while `error` implies failure; neither describes a user stop.

## Considered Options

* Persist `running`, `interrupted` and explicit `draft` statuses.
* Show running state only through the initiating tab's socket state.
* Mark stopped turns as `done` or `error`.
* Interpret a missing status as `draft`.

## Decision Outcome

Chosen option: "Persist `running`, `interrupted` and explicit `draft` statuses", because
the board must record work in progress and distinct endings for every reader.

See [Run states](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/chain-runs.md) for the working rule.

### Consequences

* Bad, because every play adds a board write before the prompt.
* Bad, because killing the whole service can leave `running` persisted: the loop cannot
  execute its exit handling. That task must be reset by hand.
