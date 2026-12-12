---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-29
tags: ["hybridflow", "terminology", "tasks", "harness"]
triggers: ["working directory", "task folder", "conversation folder", "settings.folder", "workDir", "cwd"]
---

# 00045 — The harness receives the working directory as an absolute path.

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

Distinguish the task folder, conversation folder and working directory because each operation expects a different representation.

See [Working-directory representations](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/concepts.md) for the working rule.
