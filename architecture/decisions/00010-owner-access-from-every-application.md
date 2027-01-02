---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-13
tags: ["security", "authentication", "worker", "hybridflow-store", "applications"]
triggers: ["owner account", "files_user", "files_reader", "listening client", "default roles", "public registration", "KIAO_WORKER_READER_ROOTS", "turn token", "service bearer"]
supersedes: ["00001"]
superseded_by: []
---

# 00010 — Every application uses the owner's account with full access.

## Context and Problem Statement

[ADR 00001](00001-one-person-owns-system.md) assumed one owner but made an exception
for listening applications. The owner uses those clients too. Should a client that
only plays media require a separate account and a restricted set of folders? Server
authentication and credentials for services and individual turns must keep working.

## Considered Options

* **A1. Give the owner full access from every application.** Assign `files_user` explicitly
  to the owner's account alone. Use that account in all clients. Require the role on protected
  user requests in worker and hybridflow-store.
* **A2. Retain a separate reader role.** Sign listening clients in with a `files_reader`
  account. Restrict its requests to approved read operations and paths under the roots
  configured in `KIAO_WORKER_READER_ROOTS`.

## Decision Outcome

We chose **A1** because switching applications leaves the owner's rights unchanged.
A listening client can limit the operations it offers while the server checks the
same identity and role for every application.

See [C-004 — Application access](../constraints.md#c-004--application-access).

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
