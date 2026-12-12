---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-09-02
tags: ["hybridflow", "board", "prompt", "dashboard", "worker"]
triggers: ["description", "log", "replay", "follow-up question", "title as prompt", "empty card", "retry sends", "body", "quick box"]
supersedes: []
superseded_by: []
---

# 00009 — Task body is description sent; answers file separately.

## Context and Problem Statement

Keeping prompts and answers in one task body resends earlier answers as instructions on
replay. Including the title also resends it on every turn and makes a rename change the prompt.

## Considered Options

* Separate the description sent to a turn from its returned log.
* Keep prompts and answers together in the task body.
* Include the task title in each prompt.

## Decision Outcome

Chosen option: "Separate the description sent to a turn from its returned log", because a
card can accept follow-up work in its existing conversation without resending previous answers.

See [Task prompts and completion](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/chain-runs.md) for the working rule.

### Consequences

* Bad, because a played card shows only its title once its description is cleared.
* Bad, because no migration separates old answers already in `body`. They would be sent
  whole if the user explicitly returned a completed card to `ready`.
* Bad, because `log` grows without bound. It stays editable and is serialized last.
