---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-20
tags: ["dependencies", "conformance", "coverage"]
triggers: ["allowed dependencies", "unknown dependencies", "closed scope", "incomplete analysis"]
---

# 00019 — Unlisted imports block builds in closed scopes and prompt review elsewhere.

## Context and Problem Statement

The [worker families](00008-worker-package-cohesion.md) and
[Dashboard plugins](/exchange/dashboard/docs/plugins-assembly.md#build-model) have
well-defined boundaries. Other components have only partial lists of expected
dependencies. When the analyzer resolves both ends of an import but finds no matching
permission or prohibition, should the check fail or request review?

## Considered Options

* **A1. Close every scope.** List all permitted destinations for every source component. Fail
  the check for any observed import outside its source's list.
* **A2. Block only explicit prohibitions.** Declare forbidden pairs for the entire assembly.
  Allow expected imports and report every other resolved pair for review without failing the
  check.
* **A3. Choose the policy per scope.** Reject explicit prohibitions everywhere. In closed
  scopes, reject imports outside the `only` list. In open scopes, flag unmatched imports
  for review.

## Decision Outcome

We chose **A3** because it enforces known boundaries while making gaps in the rules
visible. For example, an import from one Dashboard plugin to another fails the closed
plugin rule. A resolved import outside all rules receives `review`.

Under [C-020](../constraints.md#c-020--dependency-boundaries-and-measures), missing
analysis evidence has its own diagnostic. Cohesion and coupling scores do not
determine the verdict.

See the [policy and execution contract](../../bin/architecture/README.md#interpreting-a-check)
and [assembly-owned definitions](00018-assembly-dependency-definitions.md).
