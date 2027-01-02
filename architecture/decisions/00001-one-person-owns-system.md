---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "deprecated"
date: 2026-08-31
tags: ["security", "premise", "runtime", "worker", "dashboard"]
triggers: ["sandbox", "isolation", "bypass permissions", "trusted folder", "confirmation", "reader role", "scope not sandbox", "KIAO_WORKER_CLAUDE_BYPASS_ENABLED", "core.ResolvePath", "resolveClaudeFolder", "--add-dir", "files_reader"]
supersedes: []
superseded_by: ["00010"]
---

# 00001 — Each KIAO installation has one user, its owner.

> **Obsolete.** The [shared access contract](../../docs/solution-design/protocol.md#requests-and-authorization)
> states the current rules for installation ownership and application access.

## Context and Problem Statement

KIAO can run commands and install software on a workstation, on a server or in Docker.
Publishing a container port can expose those operations to the network. Should the image
assume a different relationship between the person issuing commands and the machine owner?

## Considered Options

* **A1. Assume one owner in every runtime.** Offer the owner the same execution and
  installation features locally, on a server and in Docker. Set access defaults for each
  deployment.
* **A2. Treat the image as an exception.** Assume that a caller on a published port might
  be someone other than the owner. Restrict command execution specifically in containers
  by requiring permission prompts.

## Decision Outcome

We chose **A1** because the same person owns the installation and the machine in all three
cases. Network exposure informs the image's defaults, including whether a turn may bypass
permission prompts.

The original policy still treated listening clients as separate readers.
[ADR 00010](00010-owner-access-from-every-application.md) removes that exception.
[C-003 — Installation ownership](../constraints.md#c-003--installation-ownership) remains in force.
