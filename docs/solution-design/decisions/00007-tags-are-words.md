---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-08-31
tags: ["hybridflow", "tags", "store", "dashboard", "worker"]
triggers: ["new tag", "tag colour", "rename tag", "grey tag", "tag picker", "paste across instances", "shared/color/ink.ts", "workflow_doc.go"]
supersedes: []
superseded_by: []
---

# 00007 — Tags are words on documents; store maps colours.

## Context and Problem Statement

Boards must be hand-writable and tags must retain their meaning across KIAO installations.
A tag ID requires another document lookup and names nothing in a different store; tag words
remain readable to both people and an agent filing a card.

## Considered Options

* Store tag words on documents and colors in a store catalogue.
* Store IDs referencing the tag catalogue.
* Rewrite every document when a catalogue label is renamed.

## Decision Outcome

Chosen option: "Store tag words on documents and colors in a store catalogue", because
documents remain readable and portable independently of the source store's catalogue.

See [Tags and store configuration](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/document-store.md) for the working rule.

### Consequences

* Bad, because renaming a catalogue entry leaves existing documents with the old word,
  displayed grey. Restoring that entry restores their color. IDs would provide automatic
  rename, but at the cost of document independence; rewriting all documents on each
  keystroke would require a store-wide pass honoring `.kiao-files` and confirmation.
