---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-20
tags: ["skills", "apm", "agents", "worker"]
triggers: ["skill delivery", "agent skill dependencies", "skill versions", "plugin skill mapping", "legacy skills in the store or home"]
---

# 00012 — Each turn loads skills from the agent's published APM package.

## Context and Problem Statement

A worker could install skills from an assembly catalogue and filter them by enabled
plugins. An agent's published package could include a different version of the same
skill. Which source should determine the instructions a turn receives when a plugin
setting or a shared skill changes?

## Considered Options

* **A1. Deliver skills through the published agent package.** Include the agent's own skills
  and declare shared skills in `apm.yml`. Install the locked package and supply its skill
  catalogue to the harness each turn.
* **A2. Keep an assembly catalogue alongside agent packages.** Have the worker load embedded
  and assembly skills, filter them by enabled plugins and install the selection alongside each
  published agent's skills.

## Decision Outcome

We chose **A1** because the same publication must supply the same instructions across
workers. Updating a plugin setting alone cannot change a conversation's skills.

See [C-015 — Skill delivery](../constraints.md#c-015--skill-delivery).
