---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-09-21
tags: ["dashboard", "bookmarks", "store"]
triggers: ["bookmark note render", "edit bookmark", "percent-encoded link", "old bookmarks.md", "rendered note", "bookmark", "kept at hand", "panel list", "bookmark identity", "link out of store", "title", "link", "note"]
supersedes: []
superseded_by: []
---

# 00025 — Bookmarks are ordered JSON entries with title, link and note.

## Context and Problem Statement

Bookmarks need independently editable titles, targets and rendered notes, and must travel
and be versioned beside their referenced documents. Markdown sections do not separate those fields.

## Considered Options

* Store an ordered JSON list of title, link and note entries.
* Represent bookmarks through Markdown section syntax.

## Decision Outcome

Chosen option: "Store an ordered JSON list of title, link and note entries", because
separate fields support those edits in an ordinary store document.

See [Dashboard bookmarks](/exchange/dashboard/src/plugins/bookmarks/README.md) for the working rule.
