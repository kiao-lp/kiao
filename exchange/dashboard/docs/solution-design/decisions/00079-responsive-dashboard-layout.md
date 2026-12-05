---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-02
tags: ["dashboard", "layout", "view-state"]
triggers: ["window docking", "column proportions", "small-screen layout", "viewport breakpoint", "dashboard-view-state-small.json"]
supersedes: ["00011"]
---

# 00079 — Dashboard switches layout when the viewport crosses the breakpoint.

## Context and Problem Statement

Docking a desktop window can halve its width during an editing session. Two fixed side
columns can then consume the space needed for the document and its resize handles.
The owner already has a separate configuration for narrow viewports.

## Considered Options

* Select the screen configuration on page load and keep the side widths in pixels.
* Scale the visible columns proportionally and switch configurations at the viewport breakpoint.

## Decision Outcome

Dashboard scales the visible columns proportionally and switches configurations at the
viewport breakpoint. This preserves the chosen division of space and applies the existing
compact arrangement as soon as a window needs it.

At 1,024 CSS pixels or less, Dashboard uses `dashboard-view-state-small.json`. Above
that width it uses `dashboard-view-state.json`. A half-width Full HD window therefore
uses the same configuration as a phone. Each document owns its pending writes. The open
editor and current route survive the switch.

This supersedes the page-load selection in [00011 — View state chosen by viewport width, documents separate.](../../../../../docs/solution-design/decisions/00011-small-screen-view-state.md)
