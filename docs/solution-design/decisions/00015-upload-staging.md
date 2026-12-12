---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-09-08
tags: ["upload", "staging", "review", "worker", "dashboard"]
triggers: ["upload folder", "review upload", "safe import", "unsafe import", "sweep", "git-ignored upload", "subsidiary", "POST /staging", "DELETE /staging", "/moveBatch", "/reindex", "/listRecursive"]
supersedes: []
superseded_by: []
---

# 00015 — Uploads staged hidden for review before store entry.

## Context and Problem Statement

Uploaded folders can contain documents whose contents the owner has not inspected.
Direct upload makes Git, navigation and link fixing treat them as accepted store documents
before review; existing search conversions can make them readable first.

## Considered Options

* Upload into hidden staging, convert and review before importing.
* Upload directly into the browsed store folder and sort afterward.

## Decision Outcome

Chosen option: "Upload into hidden staging, convert and review before importing", because
the owner can inspect readable content before the store has anything to undo.

See [Upload staging and review](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/staging-import.md) for the working rule.
