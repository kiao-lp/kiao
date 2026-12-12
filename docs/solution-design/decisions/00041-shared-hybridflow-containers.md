---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-17
tags: ["docker", "hybridflow", "runner"]
triggers: ["shared agent catalogue", "remote Docker boards", "KIAO_WORKER_HYBRIDFLOW_URL"]
supersedes: ["00018"]
---

# 00041 — Containers and installed runners can share an online hybridflow-store instance.

## Context and Problem Statement

Several Windows Docker instances and installed `kiao` commands need the online boards and
agent catalogue while executing on their own files. Browser and runner must use the same
hybridflow-store instance.

## Considered Options

* Proxy browser requests through the worker to the configured hybridflow-store instance.
* Require every image instance to use its embedded hybridflow-store instance.

## Decision Outcome

Chosen option: "Proxy browser requests through the worker to the configured hybridflow-store instance",
because the worker already authenticates and attributes remote hybridflow requests.

See [Assembly and shared-store boundaries](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/architecture.md) for the working rule.

Supersedes [ADR 00018](00018-image-serves-own-boards.md).
