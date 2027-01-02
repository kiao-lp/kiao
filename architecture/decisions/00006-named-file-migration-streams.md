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

# 00006 — The worker tracks migrations by source and verifies retirement baselines.

## Context and Problem Statement

An assembly can add migrations to the base distribution. The same version number can
occur in two directories, and an upgrade can leave old scripts on disk. How should the
worker identify pending migrations after a move or an upgrade, and when can it discard
applied history?

## Considered Options

* **A1. Track versions by stable source ID.** Run pending base scripts first. Compact the
  ledger only when the complete history matches the declared baseline and retired scripts
  are absent.
* **A2. Share one version counter.** Combine the base and extension directories into a single
  sequence. Record one highest applied version and skip every script at or below it across all
  sources.
* **A3. Reset history without checking installed scripts.** Clear the recorded versions at
  cutover and let startup rediscover pending migrations from the directories still on disk.

## Decision Outcome

We chose **A1** because an extension with a higher version could otherwise suppress
new base migrations. A stable ID survives directory moves, and checking the baseline
prevents an upgrade from replaying retired scripts.

See [C-006 — File-store migrations](../constraints.md#c-006--file-store-migrations).
