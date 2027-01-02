---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-10-18
tags: ["agents", "pi", "profiles", "sessions", "worker", "hybridflow-store", "dashboard", "kiao-worker", "kiao-mcp", "kiao-image", "kiao-executable"]
triggers: ["Pi", "execution profile", "provider connection", "profile fork", "deferred message", "HarnessDriver", "HarnessRun", "profileId", "HarnessDeferred"]
supersedes: []
superseded_by: []
---

# 00005 — Workers resolve Pi profiles per turn and keep sessions per conversation.

## Context and Problem Statement

Two conversations can use the same Pi installation and provider account while retaining
different model histories. Installations and credentials can change independently of the
agent's instructions. What should the board send to the worker, and how should a new turn
recover the right account and session?

## Considered Options

* **A1. Resolve Pi profiles on the worker.** Reference a profile by ID on the board.
  For each turn, resolve the installation and credentials locally and open the conversation's
  own native session.
* **A2. Send Pi settings through the board.** Store the executable path and provider
  credentials with the board configuration. Pass them to the selected worker when it launches
  Pi for the conversation.

## Decision Outcome

We chose **A1** because the executing worker knows its installations and accounts.
Conversations can share a profile without sharing model history. A fork that switches
profiles starts a separate native session with context from the transcript.

See [C-011 — Pi profiles](../constraints.md#c-011--pi-profiles) and the
[Pi session lifecycle](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/pi.md#options-conversations-and-turns).

### Consequences

* Bad, because each Pi version needs protocol and distribution qualification, and pinned
  resources need an RPC-compatible browser mapping.
* Bad, because OAuth and terminal-only extensions remain unavailable until their lifecycle
  meets these contracts.
