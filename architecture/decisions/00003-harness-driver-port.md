---
document:
  status: APPROVED
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-09-03
tags: [ "harnesses", "worker", "architecture" ]
triggers: [ "new harness", "remove a harness", "CLI protocol change", "turns.Engine", "HarnessDriver" ]
supersedes: []
superseded_by: []
---

# 00003 — Each harness driver translates its own CLI protocol.

## Context and Problem Statement

Harness CLIs **evolve rapidly and independently of KIAO**. As the market changes,
we expect to **add and remove harnesses frequently**.

Where should Hybridflow handle each CLI protocol so we can make these changes
without modifying the turn engine (`turns.Engine`) each time?

## Considered Options

Both diagrams show how `turns.Engine` works with Claude Code and Codex.
**Single-headed arrows** show method calls. **Double-headed arrows** show CLI
exchanges. **Dotted lines** connect an interface to the drivers that implement it.

* **A1. Give each harness a driver.** `turns.Engine` calls methods through the Go
  interface `HarnessDriver`. Each driver implements that interface and handles its
  own CLI protocol.

```mermaid
flowchart LR
    subgraph engine["turns.Engine"]
        rules["Turn lifecycle"]
    end
    subgraph claude["ClaudeDriver"]
        c["Claude protocol<br/>handler"]
    end
    subgraph codex["CodexDriver"]
        x["Codex protocol<br/>handler"]
    end
    rules -->|calls| port["«interface»<br/>HarnessDriver"]
    port -.- claude
    port -.- codex
    c <--> cc(["Claude Code CLI"])
    x <--> cx(["Codex CLI"])
```

* **A2. Keep protocol handling in the turn engine.** `turns.Engine` handles each
  harness's CLI protocol alongside the shared rules for managing turns.

```mermaid
flowchart LR
    subgraph engine["turns.Engine"]
        rules["Turn lifecycle"]
        c["Claude protocol<br/>handler"]
        x["Codex protocol<br/>handler"]
        rules -->|calls| c
        rules -->|calls| x
    end
    c <--> cc(["Claude Code CLI"])
    x <--> cx(["Codex CLI"])
```

## Decision Outcome

We chose **A1** so **`turns.Engine` can evolve independently of the harness CLIs**.
When a CLI changes, we can adapt its driver. When we add or remove a harness,
we can change the set of registered drivers without reworking the Hybridflow core.

A recorded conversation retains its harness and transcript independently of driver availability.
Executing a turn requires the selected driver. A fork onto another harness starts a new native
session with the copied transcript available as context.

See [Harness execution and transport](/operation/worker/docs/components.md#harness-execution-and-transport)
and the [`HarnessDriver` interface](/operation/worker/internal/hybridflow-runner/harnesses/driver.go).
