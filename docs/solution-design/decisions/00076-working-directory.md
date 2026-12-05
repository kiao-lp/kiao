---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-29
tags: ["hybridflow", "terminology", "tasks", "harness"]
triggers: ["working directory", "task folder", "conversation folder", "settings.folder", "workDir", "cwd"]
---

# 00076 — The harness receives the working directory as an absolute path.

## Context and Problem Statement

Dashboard calls the task's `settings.folder` field **Working directory**, and the
conversation protocol uses the same term for a path relative to the DCMS root.
The harness starts in an absolute path on the worker. These representations have
different bases of resolution, and a task setting can also contain an expression.

## Considered Options

* Use *working directory* for the task setting, the stored conversation path and the
  path supplied to the harness.
* Give the editable setting, the stored conversation path and the harness argument
  distinct terms.

## Decision Outcome

Use *task folder* for the editable setting, *conversation folder* for the stored
path, and *working directory* for the execution directory whose absolute path the
runner supplies to the harness. The names tell callers which representation an
operation expects. The stored forms identify a location within DCMS, and each
runner resolves it on its own machine.

Existing boards, conversations and trace readers continue to use `settings.folder`,
`folder` and `workDir` in their respective formats.
[Hybridflow concept catalog](../../architecture/data/hybridflow-concept-catalog.md)
