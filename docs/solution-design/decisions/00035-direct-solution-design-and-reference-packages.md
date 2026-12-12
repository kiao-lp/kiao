---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "partially superseded by ADR-00049 (documentation placement)"
date: 2026-10-24
tags: ["docs", "repo", "conventions", "build", "solution-design", "kiao-style", "kiao-worker", "kiao-mcp"]
triggers: ["architecture terminology", "solution design", "documentation ownership", "implementation review", "container design", "global design location", "reference package path", "standalone repository", "portable links", "file:", "build-reference.sh", "stage-kiao-mcp.sh"]
supersedes: []
superseded_by: ["00049"]
---

# 00035 — Architecture, solution designs and reference packages have distinct homes.

## Context and Problem Statement

Concepts, implementation guidance and shared packages need distinct owners and entry
points. Base documentation must remain readable as an independent repository.

## Considered Options

* Separate architecture, owner-local solution designs and direct reference-package homes.

Other considered options were not recorded.

## Decision Outcome

Keep architecture and solution design distinct, and give reference packages direct homes, because the roles of concepts, implementation guidance and shared code differ.

See [Architecture terminology](/docs/architecture/README.md), [Reference package builds](/bin/README.md) for the working rule.

[ADR 00049](00049-agent-development-documentation.md) replaces the placement provisions.
