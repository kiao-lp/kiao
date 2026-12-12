---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-06
tags: ["ui", "tooltip", "dashboard", "agents"]
triggers: ["new interface", "existing panel", "compact form", "unlabelled control", "tooltip wording", "kiao-ui-design"]
---

# 00048 — KIAO Coder owns the design rules for KIAO interfaces.

## Context and Problem Statement

The task editor fits its actions beside its tabs. Credential Store devotes several lines to
the panel name, field labels and actions before another entry is visible. Compact controls
recover that space when someone can still identify each control and understand its effect.
The conventional close icon exposed a gap in the previous tooltip rule.

## Considered Options

* Limit tooltips to controls judged unfamiliar and keep guidance in individual component documents.
* Give KIAO Coder one internal skill for designing and reviewing new and existing interfaces.

## Decision Outcome

Give KIAO Coder one skill for designing and reviewing interfaces. This keeps the criteria available across Dashboard and native apps.

See [KIAO interface design rules](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-ui-design/SKILL.md) for the working rule.
