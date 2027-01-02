---
document:
  status: APPROVED
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-11
tags: ["docs", "repo", "skills", "adr"]
triggers: ["documentation placement", "container context", "shared guidance", "working reference", "ADR"]
superseded_by: []
---

# 00015 — KIAO packages shared development guidance in skills by topic.

## Context and Problem Statement

An agent working in one container may need the contract shared by Dashboard and the
worker. How should the agent find that guidance from its working directory? Where
should maintainers update current rules while keeping the reasons for past decisions
available?

## Considered Options

* **A1. Keep shared guidance in global solution design.** Document contracts and flows under
  `docs/solution-design/`. Link to them from each container's guide and keep implementation
  details beside the code.
* **A2. Package shared guidance in development skills.** Group contracts and flows by topic in
  the agent's skills. Keep local designs in each container's `docs/` directory and link
  decision records to the current rules.

## Decision Outcome

We chose **A2** because an agent receives the shared contracts it needs with its
publication, even when it starts inside one container. Maintainers update each rule in
one place while the decision record preserves the rationale.

See [C-016 — Architecture and solution design](../constraints.md#c-016--architecture-and-solution-design)
and [C-017 — Development documentation](../constraints.md#c-017--development-documentation).
