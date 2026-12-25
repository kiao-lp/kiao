---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-20
tags: ["dependencies", "conformance", "coverage"]
triggers: ["allowed dependencies", "unknown dependencies", "closed scope", "incomplete analysis"]
---

# 00025 — Each boundary declares how to treat unlisted imports.

## Context and Problem Statement

The [worker families](00014-worker-package-cohesion.md) and [Dashboard plugins](00005-dashboard-assembled.md)
have explicit responsibilities. Other parts of an assembly can have an incomplete catalogue
of expected relations. [C-020](../contraintes.md#c-020--dependency-boundaries-and-measures)
requires explainable checks even when coverage varies.

## Considered Options

* Deny every unlisted relation.
* Block explicit prohibitions everywhere and report all other unknown relations.
* Declare exhaustive permissions where the boundary is known and use explicit prohibitions elsewhere.

## Decision Outcome

We chose **exhaustive permissions in closed scopes and explicit prohibitions elsewhere**.
This protects established boundaries without declaring unreviewed relations compliant.
An unmatched relation outside a closed scope stays visible for review.
An analysis gap carries its own reason. Scores describe the observed graph independently
of the verdict.

See the [policy and execution contract](../../../bin/architecture/README.md#interpreting-a-check)
and [assembly-owned definitions](00024-assembly-dependency-definitions.md).
