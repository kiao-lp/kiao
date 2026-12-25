---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-20
tags: ["build", "dependencies", "nx", "conformance"]
triggers: ["standalone build", "security checks", "project graph", "component boundaries", "cohesion", "coupling"]
---

# 00023 — Nx orchestrates builds and Conformance checks dependency boundaries.

## Context and Problem Statement

KIAO needs to build its projects and detect when code crosses a declared boundary.
A larger assembly must be able to invoke the same operations while the
[base distribution remains self-contained](00009-split-monorepo.md).

## Considered Options

* Use Nx with Conformance.
* Use moon with a separate TypeScript check.
* Keep the existing scripts and build a shared dependency checker.
* Adopt Turborepo or Bazel, or develop a dedicated build system.

## Decision Outcome

We chose **Nx with Conformance** to orchestrate native build commands and check
project boundaries against the same project graph. Nx and moon tied in the
[criteria × options matrix](00023-nx-conformance/C-020-matrice.cropt.json). The deciding factor
was that Conformance traced a forbidden import between Dashboard plugins to its
source file and checked Go dependencies supplied by a small `go list` adapter.

The base checkout owns its build and verification commands, including security checks.
A larger assembly can call them without adopting Nx itself. See
[C-001](../contraintes.md#c-001--standalone-distribution).

Keep build prerequisites, source imports and runtime calls distinct. Compare observations
with the declared boundaries and expose the results to documentation tools. Report
cohesion and coupling with their scope so readers can interpret them independently
of rule violations. See [C-020](../contraintes.md#c-020--dependency-boundaries-and-measures).
