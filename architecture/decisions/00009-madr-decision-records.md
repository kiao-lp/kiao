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

# 00009 — KIAO uses MADR 4.0.0 with optional metadata and catalogue extensions.

## Context and Problem Statement

Existing records stored the decision statement and status under a custom YAML
`decision` key. MADR 4.0.0 uses a Markdown heading and optional top-level fields.
How should authors and Dashboard handle existing records, including search tags,
replacement links and the separate publication status of the document?

## Considered Options

* **A1. Standardize on MADR 4.0.0.** Use the H1 for the title. Move optional decision metadata
  to the YAML root alongside catalogue fields such as `tags` and `supersedes`. Keep
  publication metadata under `document`.
* **A2. Support both record formats.** Keep existing `decision.statement` and
  `decision.status` fields. Have Dashboard detect the format and map either the nested fields
  or the MADR heading and metadata into the same view.

## Decision Outcome

We chose **A1** because authors and Dashboard can use one format while preserving
search terms, record relationships and the distinction between decision status and
document status.

See [C-019 — Decision format](../constraints.md#c-019--decision-format) and the
[Dashboard decision record viewer](/exchange/dashboard/docs/README.md#decision-record-viewer).

### Confirmation

Parser tests cover optional metadata, bare records, invalid headers and document-status
separation. Browser tests cover the table, filtering, sorting, opening and dragging.
