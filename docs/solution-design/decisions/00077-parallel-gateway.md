---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-29
tags: ["hybridflow", "terminology", "dashboard", "worker", "hybridflow-store"]
triggers: ["parallel gateway", "exclusive gateway", "ParallelGateway", "gateway type value"]
---

# 00077 — Parallel gateway names the flow node that waits for all incoming branches.

## Context and Problem Statement

Hybridflow has parallel and exclusive gateways. The name *gateway* has also been used
for the parallel type in code and documentation. The two types give an arrival different
consequences, so a generic name makes it unclear whether a flow node is still waiting
for other branches or can move forward. Existing clients and saved boards use `gateway`
as the type value for the parallel gateway.

## Considered Options

* Keep *gateway* as the name of the parallel type in code and documentation.
* Use *parallel gateway* for the concrete type and *gateway* for the family.

## Decision Outcome

Use *parallel gateway* in prose and labels and `ParallelGateway` in identifiers for
that type. This makes the synchronization and execution rules distinguishable from
exclusive routing. Name shared behavior by what it does. For example, the canvas
uses a diamond for both gateway types and for the limiter.

Keep `gateway` as the type value in PostgreSQL, the API, the clipboard and board
archives so stored data and existing clients continue to work. The chain-run log
continues to record `gateway-waiting` and `gateway-forked` for parallel gateway decisions.
[Hybridflow concept catalog](../../architecture/data/hybridflow-concept-catalog.md)
