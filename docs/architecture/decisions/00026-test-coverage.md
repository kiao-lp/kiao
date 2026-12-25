---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-20
tags: ["architecture", "test-coverage", "dashboard"]
triggers: ["testCoverage", "npm run metrics", "changed-code coverage"]
---

# 00026 — Combined evaluations retain test coverage with the dependency snapshot.

## Context and Problem Statement

Developers compare test coverage with coupling on the same [components](00024-assembly-dependency-definitions.md).
Agents need precise locations for changed code. The [standalone checkout](00009-split-monorepo.md)
must produce both results without running KIAO. The [build](00023-nx-conformance.md)
checks dependency boundaries on every invocation.

## Considered Options

* Join a supplementary metrics file to the latest dependency report.
* Embed coverage in an on-demand evaluation and keep detailed profiles available locally.
* Give test coverage a separate explorer and independent history.

## Decision Outcome

We chose **embedded coverage in an on-demand evaluation** so every archived snapshot
preserves the component identities, numerators, denominators and suite outcomes used
for comparison. The [measurement command](../../../bin/architecture/README.md#test-coverage)
maintains a separate history from the build. The Architecture panel and Markdown renderer
share the summary. Agents can query detailed results without loading Dashboard.

### Consequences

* The full evaluation costs a test run. Routine builds retain their existing check.
* Consumers must distinguish absent counters, measured zero and incomplete runs.
* Historical file counts travel with the report. Retaining exact locations for the same
  period requires archiving the corresponding detailed report.
