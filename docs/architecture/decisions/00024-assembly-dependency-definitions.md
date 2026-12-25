---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-20
tags: ["architecture", "dependencies", "assemblies"]
triggers: ["architecture.json", "graph projection", "dependency plan", "assembly extensions"]
---

# 00024 — Each assembly owns its dependency definition.

## Context and Problem Statement

[C-020](../contraintes.md#c-020--dependency-boundaries-and-measures) needs stable identities
for components, source analysis, measures and documentation. The [build workspace](00023-nx-conformance.md)
belongs to the [standalone base](00009-split-monorepo.md). An assembly may contribute
plugins and other containers that have no build project there.

## Considered Options

* Keep the authoritative description in Nx project metadata.
* Give each assembly a versioned JSON definition and project the combined model into Nx.

## Decision Outcome

We chose **a versioned JSON definition per assembly**. Consumers can read the
[definition](../../../architecture.json) or the [resolved report](../../../bin/architecture/README.md)
without loading Nx. Components keep their IDs when the build changes.
The assembly supplies additional sources and rules. Existing catalogues retain ownership
of plugin descriptions and resource revisions.

### Consequences

* The projection must keep Nx project identities and source evidence aligned.
* Adding a component usually changes data alone. Adding a language requires an extractor
  and coverage tests.
* Build order, source imports and runtime contracts can share identities while preserving
  their different meanings.
