---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-09-03
tags: ["harnesses", "worker", "architecture"]
triggers: ["new harness", "second harness", "turn lifecycle", "spawn", "stream", "stub driver", "no claude on PATH", "HarnessDriver", "driver.go", "driver_claude.go", "HarnessOptions", "HarnessUsage", "HarnessLogin", "HarnessMCP", "driver_stub_test.go", "claude_ws.go"]
supersedes: []
superseded_by: []
---

# 00006 — Turns go through HarnessDriver port; Claude CLI is one implementation.

## Context and Problem Statement

`claude_ws.go` mixed socket fan-out, turn registry and CLI translation in 2450 lines.
Only the third concern belonged to Claude, making lifecycle tests depend on its protocol.

## Considered Options

* Isolate CLI execution behind `HarnessDriver` and optional side ports.
* Keep CLI protocol translation mixed with socket and turn management.

## Decision Outcome

Chosen option: "Isolate CLI execution behind `HarnessDriver` and optional side ports",
because the hub can manage and test complete turns independently of a CLI.

See [Harness execution and transport](/operation/worker/docs/solution-design/components.md#harness-execution-and-transport).

### Confirmation

[`stubDriver`](/operation/worker/internal/hybridflow-runner/http/driver_stub_test.go)
lets tests spawn, stream, answer and stop turns without `claude` on PATH.
Board tests retain an end-to-end protocol path through a shell-script CLI fixture.
