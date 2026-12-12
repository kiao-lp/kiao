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

# 00030 — Pi resolves worker-owned profiles; sessions stay conversation-owned.

## Context and Problem Statement

Installations, accounts and connections change independently of agent instructions.
Boards should not transport local paths or credentials, and host configuration must not
silently select another profile's account.

## Considered Options

* Resolve worker-owned execution profiles per turn and keep sessions with conversations.
* Move local installation paths or credentials through the boards.

## Decision Outcome

Chosen option: "Resolve worker-owned execution profiles per turn and keep sessions with conversations",
because runner-local composition and native sessions preserve configuration ownership and model context.

See [Pi profiles and session behaviour](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/pi.md) for the working rule.

### Consequences

* Bad, because each Pi version needs protocol and distribution qualification, and pinned
  resources need an RPC-compatible browser mapping.
* Bad, because OAuth and terminal-only extensions remain unavailable until their lifecycle
  meets these contracts.
