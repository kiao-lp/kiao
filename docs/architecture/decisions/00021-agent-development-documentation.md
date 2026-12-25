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

# 00021 — KIAO Coder carries shared development guidance.

## Context and Problem Statement

An agent working inside one deployable unit needs the rules and designs it shares with other containers. Decision records also need a durable account of the choice and its rationale.

## Considered Options

* Keep cross-container guidance under global solution design and component guides beside their code.
* Package shared guidance by intervention and keep other documents in their originating context.

## Decision Outcome

Chosen option: "Package shared guidance by intervention and keep other documents in their originating context", because scoped agents receive the relevant rules with their publication and decision records preserve the reason for the choice.

See [C-017 — Development documentation](../contraintes.md#c-017--development-documentation).
