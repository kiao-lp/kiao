---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-13
tags: ["security", "authentication", "worker", "hybridflow-store", "applications"]
triggers: ["owner account", "files_user", "files_reader", "listening client", "default roles", "public registration", "KIAO_WORKER_READER_ROOTS", "turn token", "service bearer"]
supersedes: ["00004"]
superseded_by: []
---

# 00039 — Every application uses the owner's full access.

## Context and Problem Statement

One person owns and uses the installation. The client exception in
[00004](00004-one-person-owns-system.md) treated listening applications as a different class
of user, although the owner uses them too. A client-specific role and a list of readable roots
therefore contradict the ownership premise. Removing that exception must preserve server
authentication and reject other human accounts.

## Considered Options

* Give the owner's account the same full access from every application.
* Retain a separate read-only role and root scope for listening applications.

## Decision Outcome

Chosen option: "Give the owner's account the same full access from every application",
because the application used does not change who owns the installation or their rights.

See [Shared access across applications](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/protocol.md) for the working rule.

### Consequences

* Good, because every application gives the owner the same account rights.
* Good, because other human accounts remain excluded by the server.
* Bad, because existing deployments must explicitly provision the owner's role and retire
  reader configuration; a versioned realm seed does not update a realm already in service.

### Confirmation

Worker tests cover valid owner tokens, valid tokens without `files_user`, invalid and
expired tokens, active and revoked turn tokens, and direct and symlinked file reads.
Before delivery, check these cases and verify that realm defaults do not grant `files_user`.
After delivery, renew the owner's application sessions and check access and technical calls.
