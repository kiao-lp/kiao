---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-08-27
tags: ["hybridflow", "runs", "worker", "dashboard"]
triggers: ["run ends on tab close", "countdown parked", "stop run", "notice wording", "suspend on interrupt", "agents/workflow_run.go", "POST /agents/workflow/play", "manualLive", "decideAt", "turnFault.ts", "ClaudeShow-ctx"]
supersedes: []
superseded_by: []
---

# 00002 — Worker owns play loop and Manual Live countdown.

## Context and Problem Statement

A chain can run for hours after its author closes the browser or laptop. Playback and
permission deadlines must continue and agree across connected panels.

## Considered Options

* Let worker own playback and Manual Live deadlines.
* Let a browser tab drive the loop and countdown.

## Decision Outcome

Chosen option: "Let worker own playback and Manual Live deadlines", because execution
must outlive the browser that started it.

See [Board and runner roles](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md) for the working rule.

### Consequences

* Bad, because runner and UI can write the same board. The
  [board merge contract](../../../exchange/dashboard/docs/solution-design/decisions/00006-board-merge-on-run.md)
  reconciles concurrent changes.
