---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-09-08
tags: ["import-gate", "security", "store", "worker", "dashboard"]
triggers: ["sensitive data", "regex rule", "false positive", "new category", "criticality", "underline shape", "deleted category returns", "navigator"]
supersedes: []
superseded_by: []
---

# 00016 — Sensitivity rules store-owned JSON, matching in browser.

## Context and Problem Statement

Sensitivity rules need tuning to each store's documents and must work on first use.
Compiling rules into the build prevents that tuning; restoring deleted categories would
undo the owner's choices.

## Considered Options

* Seed a store-owned JSON rule catalogue once and match in the browser.
* Compile sensitivity rules into the application build.
* Restore each missing bundled category at every startup.

## Decision Outcome

Chosen option: "Seed a store-owned JSON rule catalogue once and match in the browser",
because the owner can inspect, edit, version and transport rules without a release.

See [Import-gate rules](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/staging-import.md) for the working rule.

### Consequences

* Bad, because later bundled categories must be copied manually or the folder deleted
  for reseeding; deliberately deleted categories remain deleted.
* Bad, because recall comes at a precision cost. Patterns were narrowed against actual
  repository prose rather than matching topic words alone.

### Confirmation

The catalogue's suite uses the browser's regular-expression engine.
