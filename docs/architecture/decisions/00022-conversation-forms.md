---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-17
tags: ["hybridflow", "conversations", "forms", "json-schema", "worker", "dashboard"]
triggers: ["conversation forms", "structured questions", "form_reply", "task suspension"]
---

# 00022 — Agents request structured input at the end of a turn.

## Context and Problem Statement

A person may take minutes or days to answer. The agent needs the typed answer in
the **same conversation**. [ADR 00020](00020-typed-hybridflow-value-form.md) covers
the editor. This decision covers how the agent asks and how the task continues.

## Considered Options

- **A. Native questions.** Each harness supports different field types and reply channels.
- **B. A form in the final Markdown reply.** Every harness can produce it. The worker
  must validate the block and distinguish a request from task completion.
- **C. MCP over loopback HTTP.** This works on the host where permitted. An isolated
  container has its own loopback interface.
- **D. Local MCP over stdio.** A tool call matches a request to its answer, but the
  process must survive the wait and isolated containers need a relay.

## Decision Outcome

We chose **B**. We initially favoured D to keep the turn running where remote MCP
servers are blocked. Once we established that the **turn can end**, B removed the
dependency on a live process, MCP access and harness-specific input channels.
It follows [P-01 and P-02](../principes.md) and builds on the
[final-reply convention](00019-ai-task-completion-status.md).

The worker saves the [form request](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/conversation-forms.md)
and suspends any linked run before exporting output or advancing. A validated answer
or explicit dismissal starts the next turn. Only conversation context survives the
wait, so the agent must record any information it needs to continue.
