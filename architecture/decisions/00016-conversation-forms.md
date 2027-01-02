---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-17
tags: ["hybridflow", "conversations", "forms", "json-schema", "worker", "dashboard"]
triggers: ["conversation forms", "structured questions", "form_reply", "task suspension"]
---

# 00016 — Agents request input by ending a turn with a form.

## Context and Problem Statement

A person may take minutes or days to answer a structured question. The agent needs
the typed answer in the same conversation. [ADR 00014](00014-typed-hybridflow-value-form.md)
covers the editor. How should the agent send the request and receive the answer
across harnesses and isolated containers? Must the turn stay alive during the wait?

## Considered Options

* **A1. Use each harness's native questions.** Translate the fields it supports into Dashboard
  controls. Route the user's answer back to the pending question through that harness's reply
  channel.
* **A2. End the turn with a form.** Emit one fenced `form` block in the final reply. Save the
  request, suspend the task and start another turn in the same conversation after a validated
  answer or dismissal.
* **A3. Call an MCP server over loopback HTTP.** Expose a form tool on the worker's local HTTP
  endpoint. Hold the request open and return the submitted value to the waiting tool call.
* **A4. Run a local MCP server over standard input and output.** Launch a process for the
  harness, relay the form to Dashboard and keep the call open until the process can return the
  matching answer.

## Decision Outcome

We chose **A2** because it lets the process exit during the wait. Every harness can
send Markdown. **A1** depends on the fields each harness supports, and **A3** assumes
the harness can reach the worker's loopback interface. We initially favoured **A4**
where remote MCP was blocked, but it required a live process and a relay for isolated
containers.

This follows [P-01 and P-02](../principles.md) and builds on the
[final-reply convention](00013-ai-task-completion-status.md).

The worker saves the [form request](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/conversation-forms.md)
and suspends any linked run before exporting output or advancing. A validated answer
or explicit dismissal starts the next turn. Only conversation context survives the
wait, so the agent must record any information it needs to continue.
