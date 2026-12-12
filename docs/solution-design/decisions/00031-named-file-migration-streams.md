---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-10-20
tags: ["migrations", "worker", "assembly", "baseline", "kiao-executable", "kiao-image"]
triggers: ["migration stream", "migration source", "history purge", "baseline", "ledger reset", "migration delivery", "KIAO_WORKER_MIGRATIONS_SOURCES", "source.json", "sources.json", "files-migrations.json"]
supersedes: []
superseded_by: []
---

# 00031 — Assemblies configure named migration streams; baselines retire history.

## Context and Problem Statement

One migration counter across concatenated base and extension directories lets extension
versions suppress later base work. Retiring history must not reset a ledger while old
scripts remain discoverable.

## Considered Options

* Use stable source IDs, independent ledgers and checked retirement baselines.
* Concatenate directories under one version counter.
* Reset a ledger while old scripts remain discoverable.

## Decision Outcome

Chosen option: "Use stable source IDs, independent ledgers and checked retirement baselines",
because identity and history must survive assembly-path changes without replaying retired scripts.

See [File-store migration contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-file-store-migrations/references/contract.md) for the working rule.
