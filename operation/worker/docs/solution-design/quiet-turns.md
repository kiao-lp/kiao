---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Recovering stalled turns

**Retry stalled turns** is off by default for every harness, including Muse. The worker reads
the [harness setting](endpoints.md) at launch. It applies to chat and board turns, on the host
and in containers. All Pi profiles share the Pi setting. A change takes effect on the next turn.
Compaction has its own timeout and never triggers a retry.

## When the worker intervenes

Each harness event restarts the wait. Drivers signal activity for frames such as streaming
deltas that never become transcript blocks. A pending approval or question suspends the
wait. Answering or withdrawing the last request starts a fresh wait. A user stop or worker
shutdown cancels recovery.

| Time since the last activity | Action with retries enabled |
| --- | --- |
| 2 minutes | Send a notice and update it every minute while the harness stays quiet. |
| 8 minutes | Stop the stalled attempt and resume once in the same session. |
| 8 more minutes of silence after resuming | End the turn with a failure. Board playback can continue in one fork. |

The clock measures silence. A tool that works for eight minutes without sending any progress
can trigger a retry. The worker cannot undo side effects of the interrupted attempt.

## One turn across attempts

[`QuietTurn`](../../internal/hybridflow-runner/harnesses/quiet_turn.go) owns the timers and
the single retry. The [turn engine](../../internal/hybridflow-runner/turns/recovery.go) stops
the driver and drains its stream before launching a replacement. It keeps the conversation
reservation, turn ID, trace, permissions, tools and model. Both attempts contribute to the
same reply, usage totals and queue history. Only the final outcome settles the turn.

The replacement continues the session announced by the first driver with
`you were blocked and I had to stop you. Please resume.` If the driver never announced
a session, the engine repeats the original launch, including any pending fork and attachments.
This preserves the original request and protects the parent session of a fork.

## Muse checks the host first

The [Muse relay](muse-driver.md) owns the same timers inside the MSP host. It reads
`session/read`, replays missed events from `view/page` and checks the host journal for
growth. A completed turn settles normally. Evidence of progress starts a fresh wait.
These checks also recover a lost live view when retries are off. Draining background work
never starts another turn.

With retries enabled, Muse can cancel and replace a stalled native turn in the same host.
This example shows a board task with no progress or pending questions on either attempt.

<!-- kiao:diagram
```mermaid
timeline
  title Quiet Muse turn
  0 min : Last message received : Both timers restart
  2 min : Notice starts, updated every minute : The turn continues
  8 min : Force stop and resume : Retry 1
  16 min : Force end and fork : Resume in the fork
```
-->
![Quiet Muse turn timeline](quiet-turns.assets/01-mermaid.svg)

## A single recovery fork

The worker records `stall_recovery_exhausted` in the assistant record when recovery fails.
[Board playback](playing-board.md) uses that terminal value even when the reply contains
partial work. The task moves to a fork with the original request and the work so far.
When the harness cannot branch the native session, the first prompt includes the copied
transcript. A successful fork advances the run. If recovery fails again in the fork, the task
ends in error and playback stops.
