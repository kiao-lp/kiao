---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-10-21
tags: ["dashboard", "hybridflow", "panels", "routing"]
triggers: ["board panel", "board replaces document", "panel route", "AppRouteDeclaration.panel", "AppRouteView", "BoardPanel", "BOARD_TAB_ID", "BOARDS_TAB_ID"]
supersedes: []
superseded_by: []
---

# 00007 — Dashboard opens boards in a dedicated panel alongside documents.

## Context and Problem Statement

A user editing a board may open a document to check a detail, then return to an
unfinished node. The user might also follow a board link from an open document. Where
should Dashboard display the board, and how should it preserve work in both editors?

## Considered Options

* **A1. Give boards their own toolbar panel.** Route board URLs to the Board panel, keep
  Document mounted and store the selection and node drafts outside both panels.
* **A2. Use the document area for board pages.** Register a route without a target panel.
  Render the board in place of the document and restore the document view when the user
  navigates back.

## Decision Outcome

We chose **A1** because the user can switch between panels or move the board while
both editors retain their work.

[`AppRouteDeclaration.panel`](/exchange/dashboard/src/core/app-routes/AppRoutes-ctx.tsx)
lets a plugin route select a panel while the document remains mounted.
See [Routes and panel lifetime](/exchange/dashboard/docs/plugins/hybridflow/board-ui.md#routes-and-panel-lifetime).
