---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "partially superseded by ADR-00016 (client authorization)"
date: 2026-08-31
tags: ["security", "premise", "runtime", "worker", "dashboard"]
triggers: ["sandbox", "isolation", "bypass permissions", "trusted folder", "confirmation", "reader role", "scope not sandbox", "KIAO_WORKER_CLAUDE_BYPASS_ENABLED", "core.ResolvePath", "resolveClaudeFolder", "--add-dir", "files_reader"]
supersedes: []
superseded_by: ["00016"]
---

# 00002 — One person owns system everywhere KIAO runs.

## Context and Problem Statement

KIAO's execution and filesystem features assume the prompting person owns the installation
and machine. Treating that owner as an untrusted second operator would contradict those features.

## Considered Options

* Apply the one-person ownership premise in every runtime.
* Treat the image as a partial exception to that premise.

## Decision Outcome

Chosen option: "Apply the one-person ownership premise in every runtime", because server
and container ownership do not create another operator to protect against.

See [C-003 — Installation ownership](../contraintes.md#c-003--installation-ownership).

[ADR 00016](00016-owner-access-from-every-application.md) replaces the client authorization exception.
