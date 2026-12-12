---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-20
tags: ["apm", "git", "agents", "agentic-resource-manager", "kiao-executable"]
triggers: ["agent installation", "agent deletion", "Node agents", "agentic-resource-manager", "KIAO_AGENTIC_RESOURCE_MANAGER_URL", "KIAO_AGENTIC_DEPENDENCIES_PATH", "prepared agent packages", "executable agent storage"]
supersedes: ["00040"]
---

# 00042 — A dedicated service manages agents as runtime Git/APM repositories.

## Context and Problem Statement

Agent development and distribution need a coherent service that can be reused independently
of boards. The owner chooses which repositories to install on the shared service.
Tasks must retain agent references through server-side clone deletion and reinstallation.

## Considered Options

* Manage runtime Git/APM repositories through agentic-resource-manager.
* Retain agent source management and installation seeds in hybridflow-store and the assembly.

## Decision Outcome

Chosen option: "Manage runtime Git/APM repositories through agentic-resource-manager",
because agent source development, Git lifecycle and package delivery form one domain.

See [Agentic resource runtime](/agentic-resources/skill-kiao-agentic-resources/references/runtime.md) for the working rule.

Supersedes [ADR 00040](00040-apm-agentic-resources.md).
