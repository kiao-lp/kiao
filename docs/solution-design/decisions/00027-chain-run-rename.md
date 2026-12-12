---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-10-11
tags: ["hybridflow", "rename", "runs", "board", "worker", "dashboard"]
triggers: ["workflow word", "chain run", "board content", "run logs", "workflow-runs dir", "old path alias", "WorkflowRunner", "workflow vs run", "workflows panel", "protocol 15", "workflow face", "boardSpots", "WorkflowView", "/hybridflow-runner/chain-runs/*", "ChainRunner", "chainRun", "chainRuns", "BoardContent", "BoardDetailDto", "BoardCanvas", "protocol 19", "chain-runs/", "hybridflow-ui-chain-runs"]
supersedes: []
superseded_by: []
---

# 00027 — Boards are boards; executions are chain runs.

## Context and Problem Statement

Workflow named both a board and an execution, while a board can hold several coherent
sets of linked nodes. That ambiguity left no distinct name for the third concept.

## Considered Options

* Name the document a board and its execution a chain run.
* Keep workflow for both board and execution vocabulary.

## Decision Outcome

Chosen option: "Name the document a board and its execution a chain run", because one run
executes one chain and workflow remains available for a linked set of nodes.

See [Hybridflow concepts](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/concepts.md), [Chain-run contract](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/chain-runs.md) for the working rule.
