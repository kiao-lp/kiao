---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-29
tags: ["dashboard", "hybridflow", "markdown", "svg"]
triggers: ["Hybridflow in Markdown", "board illustration", "board JSON", "board renderer", "board SVG export"]
---

# 00023 — Markdown uses the Hybridflow renderer and a visual subset of board JSON.

## Context and Problem Statement

Authors want Dashboard to redraw a Hybridflow illustration as they edit its JSON
in Markdown and to export a standalone SVG for readers outside KIAO.

The document owns the illustration, in line with
[C-025](../constraints.md#c-025--state-ownership-and-lifetime). Its embedded JSON
remains the source of the drawing even if the original board changes or disappears.
Displaying the illustration requires no board service and runs no tasks.

## Considered Options

* **A1. Shared format (B).** Use one renderer for the interactive board, Markdown
  preview and SVG export. Keep only the board JSON fields needed to draw the illustration.
* **A2. Dedicated format (C).** Use the same renderer for all three views. Define
  a concise JSON format for illustrations and convert board data to that format.
* **A3. Generic graph (D).** Convert the board to Graph nodes and edges. Use Graph
  for Markdown preview and SVG export while Hybridflow keeps its own renderer.

The [comparison matrix](00023-hybridflow-in-markdown.cropt.json) assesses the three
options against six criteria.

## Decision Outcome

We chose **B (A1)**. **Visual quality and the closest possible match to Hybridflow**
come first. Both B and C share the board's drawing rules, so a correction to branch
label placement benefits the board, Markdown preview and SVG together. Graph would
need additional work to reproduce workflow groups and labelled branches.

We prefer B over C for its [**lower maintenance cost**](../principles.md#p-03--prefer-lower-maintenance-costs).
Reusing the visual fields avoids maintaining a second JSON format and a converter.
Authors increasingly rely on agents to write JSON, so ease of writing it by hand
is a secondary concern.

The shared fields have [one authoritative definition](../constraints.md#c-023--shared-contracts).
Changes to those fields must account for existing illustrations. Interaction and
execution remain the responsibility of Hybridflow.

### Confirmation

Compare a board containing a workflow and two labelled branches with its Markdown
preview and exported SVG. Check card positions, group outlines, symbols, arrows and
labels. Reopen the document without the source board and view the SVG outside KIAO.
