---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-09-15
tags: ["hybridflow", "rename", "deploy", "dashboard", "hybridflow-store", "worker"]
triggers: ["tasks-board", "workflows-service", "taskboard skill", "old env var", "old API prefix", "vault secret", "V001-V012 history", "PLUGIN_RENAMES", "/api/hybridflow", "KIAO_HYBRIDFLOW_STORE_*", "KIAO_WORKER_HYBRIDFLOW_*", "KIAO_HYBRIDFLOW_ACTOR", "V006", "kiao_hybridflow", "hybridflow-store-token"]
supersedes: []
superseded_by: []
---

# 00021 — Boards become HybridFlow: hybridflow-ui, hybridflow-store, hybridflow.

## Context and Problem Statement

The boards UI, backend and skill need one product name while domain terms and frozen
migration history retain their meaning.

## Considered Options

* Name the UI, store and skill consistently under hybridflow.

Other considered options were not recorded.

## Decision Outcome

Chosen option: "Name the UI, store and skill consistently under hybridflow", because
the three halves and their deployment vocabulary belong to the same product.

See [KIAO terminology and boundaries](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/architecture.md) for the working rule.
