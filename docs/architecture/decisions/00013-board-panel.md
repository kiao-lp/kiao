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

# 00013 — Boards have toolbar panel separate from documents.

## Context and Problem Statement

Board work, node drafts and documents need to stay mounted while the user switches between
them. Board routes should select their panel without discarding document work.

## Considered Options

* Give the board its own toolbar panel beside the Document panel.
* Render a board page in place of the document.

## Decision Outcome

Chosen option: "Give the board its own toolbar panel beside the Document panel", because
separate mounted views preserve work through navigation and placement changes.

[`AppRouteDeclaration.panel`](/exchange/dashboard/src/core/app-routes/AppRoutes-ctx.tsx)
lets a plugin route select a panel while the document remains mounted.
See [Routes and panel lifetime](/exchange/dashboard/docs/solution-design/plugins/hybridflow/board-ui.md#routes-and-panel-lifetime).
