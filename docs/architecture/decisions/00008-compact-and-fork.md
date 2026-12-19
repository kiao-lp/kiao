---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-09-14
tags: ["hybridflow", "chains", "chat", "board", "worker", "hybridflow-store", "dashboard"]
triggers: ["compact", "continue", "fork", "shared conversation", "chain cost", "fork failed", "branched from", "play order", "chain", "next task", "folder mismatch", "column play", "move right", "Done column", "chain across columns", "chat field", "delete conversation", "onSuccess.compact", "onSuccess.mode", "V005"]
supersedes: []
superseded_by: []
---

# 00008 — Compaction per card; continue forks chat per card.

## Context and Problem Statement

The old `compact` mode coupled shortening a conversation with handing it on, preventing
compaction of a final or standalone card. Continuing also made all cards share one chat,
so opening or messaging one affected every card in the chain.

## Considered Options

* Configure compaction independently and fork the conversation for each continuation.
* Keep compaction coupled to continuation in one mode.
* Reuse the same conversation across all continuing cards.

## Decision Outcome

Chosen option: "Configure compaction independently and fork the conversation for each continuation",
because cards need independent choices and their own conversation records with inherited context.

See [C-009 — Conversation handover](../contraintes.md#c-009--conversation-handover).

### Consequences

* Bad, because continuation writes a conversation per card rather than per chain.
* Bad, because failed fork or compaction stops the run with a notice.
* Bad, because a fork inherits its source folder; a chained task naming another folder stops
  continuation.
