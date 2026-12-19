---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-10-24
tags: ["worker", "go", "packaging", "dependencies"]
triggers: ["new worker package", "import cycle", "driver boundary", "code cohesion", "where to put code", "new package", "internal/", "second binary", "app.Run", "turns.Engine", "playback.TurnExecutor", "turns.RunObserver"]
supersedes: []
superseded_by: []
---

# 00014 — Worker groups code into cohesive packages within families.

## Context and Problem Statement

The runner grew to 69 production files in one package. The flat layout obscured ownership
and dependencies between protocols, drivers and lifecycles.

## Considered Options

* Group code into cohesive packages within one worker module, binary and process.
* Keep the flat package layout.

## Decision Outcome

Chosen option: "Group code into cohesive packages within one worker module, binary and process",
because explicit package APIs separate responsibilities while preserving external contracts.

See [Worker dependency direction](/operation/worker/docs/solution-design/components.md#dependency-direction).

### Consequences

* Bad, because crossing internal boundaries requires explicit APIs and integration tests
  assemble several packages. Embedded resources and staging follow resource ownership.

### Confirmation

[TestPackageDependenciesFollowResponsibilities](/operation/worker/internal/app/packages_test.go) enforces the package boundaries.
