---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-20
tags: ["architecture", "test-coverage", "dashboard"]
triggers: ["testCoverage", "npm run metrics", "changed-code coverage"]
---

# 00020 — On-demand evaluations store test coverage with the dependency graph.

## Context and Problem Statement

Developers compare test coverage with coupling for the same
[components](00018-assembly-dependency-definitions.md) over time. Agents also need
exact locations missed by tests. The [build](00017-nx-conformance.md) checks
dependencies routinely, while tests can run separately in a
[standalone checkout](../constraints.md#c-001--standalone-distribution). How should reports associate each
measurement with the component definitions used for that run?

## Considered Options

* **A1. Join coverage to the latest dependency report.** Write test counts to a separate file
  keyed by component ID. Match those IDs to the latest dependency results when displaying the
  report.
* **A2. Store both measurements in one evaluation.** Run `npm run metrics` on demand. Save
  per-file and per-component counters and suite outcomes with the dependency snapshot. Keep
  exact statement and branch locations in a local report.
* **A3. Give coverage its own explorer and history.** Archive test reports independently by
  revision. Provide a separate view for component totals and uncovered locations, and compare
  it with the dependency view for that revision.

## Decision Outcome

We chose **A2** so each archived evaluation preserves the component identities, counts
and suite outcomes used for comparison. The
[measurement command](../../bin/architecture/README.md#test-coverage) keeps a history
separate from routine builds. Dashboard and Markdown display the same summary. Agents
can query detailed locations directly.

### Consequences

* The full evaluation costs a test run. Routine builds retain their existing check.
* Consumers must distinguish absent counters, measured zero and incomplete runs.
* Historical file counts travel with the report. Retaining exact locations for the same
  period requires archiving the corresponding detailed report.
