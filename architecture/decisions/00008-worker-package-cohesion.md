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

# 00008 — The worker groups Go packages by service family and responsibility.

## Context and Problem Statement

The runner alone had 69 production files in one Go package. Turn management,
protocol handlers and drivers could reach each other's internal state directly.
How should developers organize these responsibilities while preserving a single
worker binary, its public endpoints and its stored data?

## Considered Options

* **A1. Split service families into packages by responsibility.** Keep one Go module and
  process. In the runner, separate turn execution from HTTP and harness drivers. Have `app`
  connect families through explicit interfaces.
* **A2. Keep each family in one flat package.** Separate concerns by file inside the existing
  package. Let handlers, execution code and drivers call each other's private functions
  directly.

## Decision Outcome

We chose **A1** because Go package boundaries make dependencies visible to reviewers
and enforceable by tests. The worker can keep its existing deployment and external
contracts.

See [Worker dependency direction](/operation/worker/docs/components.md#dependency-direction).

### Consequences

* Bad, because crossing internal boundaries requires explicit APIs and integration tests
  assemble several packages. Embedded resources and staging follow resource ownership.

### Confirmation

[TestPackageDependenciesFollowResponsibilities](/operation/worker/internal/app/packages_test.go) enforces the package boundaries.
