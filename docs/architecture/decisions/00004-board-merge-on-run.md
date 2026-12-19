---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-08-31
tags: ["hybridflow", "board", "sync", "dashboard"]
triggers: ["board overwritten", "concurrent edit", "conflict", "two writers", "stale write", "pre-write check", "mergeBoardContent", "boardMerge.ts", "useBoardSync"]
supersedes: []
superseded_by: []
---

# 00004 — Boards merge service and screen versions field by field.

## Context and Problem Statement

Playback and the user can edit the same board concurrently. Synchronization must preserve
independent execution updates and local edits without locking the editor.

## Considered Options

* Merge the last service state, local edits and incoming service state by stable IDs.
* Lock the entire editor during concurrent execution.

## Decision Outcome

Chosen option: "Merge the last service state, local edits and incoming service state by stable IDs",
because field-level reconciliation lets independent changes survive while editing continues.

See [Board synchronization](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md#board-synchronization).

### Consequences

* Bad, because conflicting prose edits are not spliced: local text wins.
