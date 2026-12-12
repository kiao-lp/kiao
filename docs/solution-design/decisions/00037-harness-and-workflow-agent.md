---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-11
tags: ["harness", "agent", "terminology", "migration", "worker", "hybridflow-store", "dashboard", "kiao-worker", "kiao-mcp"]
triggers: ["agent ambiguity", "platform", "execution harness", "workflow agent", "Harness", "HarnessRegistry", "Agent", "AgentVersion", "HARNESS_PROTOCOL_VERSION"]
supersedes: ["00011"]
superseded_by: []
---

# 00037 — Harness names execution tooling; agent names a managed workflow definition.

## Context and Problem Statement

Agent names both execution tooling and managed workflow definitions, although their
configuration, lifecycle and publication responsibilities differ.

## Considered Options

* Use harness for execution tooling and agent for a managed workflow definition.
* Use agent for both meanings, as in ADR-00011.

## Decision Outcome

Chosen option: "Use harness for execution tooling and agent for a managed workflow definition",
because distinct vocabulary separates the two concepts across code, wire and interfaces.

See [Hybridflow concepts](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/concepts.md), [Shared transport terminology](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/protocol.md) for the working rule.

Supersedes [ADR 00011](00011-wire-says-agent.md).
