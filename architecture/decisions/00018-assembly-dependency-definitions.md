---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-20
tags: ["architecture", "dependencies", "assemblies"]
triggers: ["architecture.json", "graph projection", "dependency plan", "assembly extensions"]
---

# 00018 — Each assembly declares dependencies in its own JSON file.

## Context and Problem Statement

The [Nx workspace](00017-nx-conformance.md) belongs to the
[standalone base](../constraints.md#c-001--standalone-distribution), but assemblies can add plugins and
containers with no build project there. Where should KIAO define component IDs and
dependency rules so that build checks, measurements and documentation refer to the
same components under [C-020](../constraints.md#c-020--dependency-boundaries-and-measures)?

## Considered Options

* **A1. Make Nx project metadata authoritative.** Represent each component as an Nx project.
  Declare ownership and rules in project metadata, then have checks and documentation tools
  read the resolved Nx graph.
* **A2. Give each assembly a versioned JSON definition.** Declare component IDs, roots and
  rules in each `architecture.json`. Merge the definitions with existing inventories and
  project the resolved model and observed imports into Nx.

## Decision Outcome

We chose **A2** because it keeps component identities stable when the build changes.
Consumers can read the [definition](../../architecture.json) or the
[resolved report](../../bin/architecture/README.md) without loading Nx.
An assembly can add sources and rules while the plugin and resource catalogues
retain ownership of their descriptions and revisions.

### Consequences

* The projection must keep Nx project identities and source evidence aligned.
* Adding a component usually changes data alone. Adding a language requires an extractor
  and coverage tests.
* Build order, source imports and runtime contracts can share identities while preserving
  their different meanings.
