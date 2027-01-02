---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-20
tags: ["build", "dependencies", "nx", "conformance"]
triggers: ["standalone build", "security checks", "project graph", "component boundaries", "cohesion", "coupling"]
---

# 00017 — Nx orchestrates builds and Conformance checks dependency boundaries.

## Context and Problem Statement

KIAO builds Go and TypeScript projects with their own tools. A Dashboard plugin
can import another plugin even when neither has a package manifest. How should KIAO
schedule builds, detect such imports and check them against the declared boundaries?
The [base distribution](../constraints.md#c-001--standalone-distribution) must run the checks on its own and
let larger assemblies reuse them.

## Considered Options

* **A1. Use Nx with Conformance.** Declare native build commands and prerequisites as Nx
  targets. Add observed TypeScript and Go imports to the project graph and run a Conformance
  rule before building.
* **A2. Use moon with a separate TypeScript check.** Define tasks and projects in YAML. Enable
  the Go extension, check project tags and map imports detected by dependency-cruiser to the
  corresponding plugins.
* **A3. Orchestrate builds with Turborepo.** Wrap non-JavaScript builds in npm workspace
  packages. Configure task order in `turbo.json` and check Go imports and dependencies within
  packages with an external analyzer.
* **A4. Model builds and boundaries in Bazel.** Declare targets and their dependencies in
  BUILD files, restrict target visibility and map labels to component IDs. Compare source
  imports with the graph returned by `bazel query`.
* **A5. Keep build scripts and add a shared checker.** Preserve the scripts' build order. Map
  `go list` and dependency-cruiser results to a JSON component catalogue and check all imports
  against its rules.
* **A6. Build a dedicated system.** Define the project format, implement a scheduler for
  native commands, extract imports by language and write the rule engine, diagnostics and
  graph export.

## Decision Outcome

We chose **A1**. Nx and moon tied in the
[criteria × options matrix](00017-nx-conformance/C-020-matrice.cropt.json).
In the trial, Nx identified the file where `activity-log` dynamically imported
`text-edit`. Conformance rejected that forbidden import and checked Go dependencies
from a small `go list` adapter on the same graph. With **A2**, finding the plugin
import required a separate source check.

The base checkout owns its build and verification commands, including security checks.
A larger assembly can call them without adopting Nx itself. See
[C-001](../constraints.md#c-001--standalone-distribution).

Keep build prerequisites, source imports and runtime calls distinct. Compare observations
with the declared boundaries and expose the results to documentation tools. Report
cohesion and coupling with their scope so readers can interpret them independently
of rule violations. See [C-020](../constraints.md#c-020--dependency-boundaries-and-measures).
