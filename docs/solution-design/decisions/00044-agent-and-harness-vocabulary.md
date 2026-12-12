---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-28
tags: ["hybridflow", "terminology", "agentic-resources", "agent", "harness"]
triggers: ["agent definition", "agentic resource composition", "execution tooling", "harness terminology"]
---

# 00044 — Agents assemble resources and harnesses execute turns.

## Context and Problem Statement

[ADR 00037](00037-harness-and-workflow-agent.md) distinguished execution tooling from
managed workflow definitions. Agent definitions now live in independent Git/APM projects,
declare dependencies and serve both tasks and free conversations. Some interface text
and protocol documentation still use *agent* or *engine* to refer to a harness.

## Considered Options

* Keep the workflow-specific definition of *agent* from ADR 00037.
* Define *agent* as a composable resource for related tasks and use *harness* for the tooling
  that executes turns.

## Decision Outcome

Define an agent as a composable resource and a harness as the tooling that executes turns. This identifies the owner of model and permission options.

See [Hybridflow concepts](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/concepts.md), [Agent publication model](/agentic-resources/skill-kiao-agentic-resources/references/resource-model.md) for the working rule.
