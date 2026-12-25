---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-20
tags: ["skills", "apm", "agents", "worker"]
triggers: ["skill delivery", "agent skill dependencies", "skill versions", "plugin skill mapping", "legacy skills in the store or home"]
---

# 00018 — Agent publications supply skills to their turns.

## Context and Problem Statement

A skill supplied by the worker can overlap with a skill selected in an agent's published APM
package. A plugin toggle can also change which instructions a turn sees while its agent publication
stays the same.

## Considered Options

* Deliver skills through the agent's published APM package.
* Keep an assembly skill catalogue alongside published agent packages.

## Decision Outcome

Chosen option: "Deliver skills through the agent's published APM package",
because the agent publication defines the instructions and dependencies of each turn.

See [C-015 — Skill delivery](../contraintes.md#c-015--skill-delivery).
