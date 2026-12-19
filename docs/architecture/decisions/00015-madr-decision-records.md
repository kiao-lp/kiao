---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-11-12
tags: ["docs", "decisions", "madr", "dashboard", "worker"]
triggers: ["new decision", "decision metadata", "MADR", "decision skill", "parseDecision"]
superseded_by: []
---

# 00015 — Decision records use MADR and its optional native metadata.

## Context and Problem Statement

Adopting MADR 4.0.0 requires consistent authoring guidance and Dashboard reading.
Keeping the custom `decision` namespace alongside MADR would retain a second format.

## Considered Options

* Use MADR with optional native metadata and retain useful catalogue extensions.
* Keep the custom namespaced decision model and a parser for both formats.

## Decision Outcome

Chosen option: "Use MADR with optional native metadata and retain useful catalogue extensions",
because one format aligns authoring and display without discarding recorded information.

See [C-019 — Decision format](../contraintes.md#c-019--decision-format) and the
[Dashboard decision record viewer](/exchange/dashboard/docs/solution-design/README.md#decision-record-viewer).

### Confirmation

Parser tests cover optional metadata, bare records, invalid headers and document-status
separation. Browser tests cover the table, filtering, sorting, opening and dragging.
