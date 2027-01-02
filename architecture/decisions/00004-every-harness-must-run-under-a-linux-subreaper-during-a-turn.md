---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-27
tags: ["harnesses", "processes", "lifecycle", "worker"]
triggers: ["new harness", "orphan process", "Codex launcher", "turn cancellation", "worker death", "setsid", "double fork", "stop and resume", "SupervisedHarnessProcess", "RunHarnessProcessSupervisor", "ProcessPending", "HarnessDriver"]
supersedes: []
superseded_by: []
---

# 00004 — Every harness must run under a Linux subreaper during a turn.

## Context and Problem Statement

For each **turn**, the worker starts
a **harness**. Its **local process tree** includes
the initial process (the **launcher**) and all descendants.

The Codex Node.js launcher, for example, starts a native executable that can run tests.
A test process can keep writing files after the launcher exits. How can the worker
stop the entire tree before the next turn in the same conversation?

## Considered Options

* **A1. Supervise the tree.** Run each launcher under a Linux **subreaper**, a supervisor
  that adopts descendants whose parents exit. Stop remaining descendants and collect their exit statuses.
* **A2. Track only the launcher.** Stop it on cancellation and wait for its exit.
* **A3. Stop the process group.** Give the launcher its own group. On cancellation,
  signal all members and wait for the launcher to exit.
* **A4. Wait for output to close.** After launcher exit, wait for both standard output
  and standard error pipes to close.

## Decision Outcome

We chose **A1 for every harness**. A descendant can outlive the launcher (A2), leave
the launcher's group (A3) or close both output pipes while still running (A4).

Each [driver](00003-harness-driver-port.md) uses its harness protocol to detect normal
completion, including background work. On launcher exit, cancellation or worker death, the
[supervisor](/operation/worker/internal/core/process/harness_process_linux.go) stops
all remaining processes in the tree. The worker must wait for confirmation that the tree
is empty before accepting another turn in that conversation or reusing the execution slot.

Services started outside the tree by an independent manager such as systemd keep running.

See [supervision by harness](/operation/worker/docs/conversations.md) for implementation status.

### Consequences

* Each launcher needs one extra process. Without Linux subreaper support or `/proc`,
  the worker must refuse to start the harness.
* Slow process termination delays the next turn.

### Confirmation

[Codex tests](/operation/worker/internal/hybridflow-runner/http/driver_codex_process_linux_test.go)
check descendant cleanup and survival of independently managed work.
[Turn lifecycle tests](/operation/worker/internal/hybridflow-runner/http/turn_lifecycle_test.go)
check that cancellation during startup cannot cause overlapping turns.
The original 17 scenarios passed 20 runs with the race detector.
