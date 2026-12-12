---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-09-04
tags: ["hybridflow", "runs", "worker", "dashboard"]
triggers: ["second run", "named run", "restart", "forget", "resume", "workflows panel", "card played twice", "agents/workflow_run.go", "play", "stop"]
supersedes: []
superseded_by: []
---

# 00012 — Worker plays several boards; runs named and persistent.

## Context and Problem Statement

One service-owned run still forces a person to wait before starting independent work on
another board, although the hub already supports four concurrent turns. Multiple runs need
distinct identities, safe writes and retained endings for restart.

## Considered Options

* Maintain named concurrent runs and retain ended runs for restart or removal.
* Allow only one run at a time.
* Remove a run as soon as it ends.

## Decision Outcome

Chosen option: "Maintain named concurrent runs and retain ended runs for restart or removal",
because independent work can proceed together and a finished run remains available to restart.

See [Chain-run contract](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/chain-runs.md) for the working rule.
