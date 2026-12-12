---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-10-03
tags: ["repo", "monorepo", "split"]
triggers: ["personal code in pub", "outward reference", "hostname", "standalone repo", "subtree split", "old monorepo path", "VITE_OIDC_AUTHORITY", "example.com"]
supersedes: []
superseded_by: []
---

# 00026 — Pub holds base KIAO without outward references.

## Context and Problem Statement

The base distribution must build, run and remain readable without another checkout,
one person's server or personal files. Assemblies still need explicit extension points.

## Considered Options

* Keep the base self-contained and receive assembly inputs through extension points.

Other considered options were not recorded.

## Decision Outcome

Chosen option: "Keep the base self-contained and receive assembly inputs through extension points",
because extensions can depend on the base while the base remains independently usable.

See [Base assembly boundaries](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/architecture.md), [Documentation placement](/agentic-resources/agent-developer/.apm/skills/kiao-documentation/SKILL.md) for the working rule.
