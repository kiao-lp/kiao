---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-09-12
tags: ["harnesses", "muse", "worker"]
triggers: ["Muse", "Spark", "sandbox", "approval", "staged config", "skills symlink", "quota unavailable", "untrusted workspace", "muse serve", "MSP", "session/start", "turn/start", "approval/decide", "userInput/answer", "turn/steer", "turn/cancel", "model/list", "settings.json", "allowAll", "onRequest"]
supersedes: []
superseded_by: []
---

# 00017 — Muse is third harness via serve host per turn.

## Context and Problem Statement

Muse conversations need approvals, questions, steering and persistent forks through the
common harness interface. `muse exec` prints a finished answer without an interactive
decision channel.

## Considered Options

* Run one `muse serve` host per turn and communicate through MSP.
* Run prompts through `muse exec`.

## Decision Outcome

Chosen option: "Run one `muse serve` host per turn and communicate through MSP", because
MSP supplies interactive channels and on-disk sessions outlive the host.

See [Muse driver](/operation/worker/docs/solution-design/muse-driver.md) for the working rule.
