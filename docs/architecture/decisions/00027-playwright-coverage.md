---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-21
tags: ["architecture", "test-coverage", "playwright"]
triggers: ["coverage:e2e", "--playwright", "browser coverage", "testCoverage"]
---

# 00027 — Playwright coverage enters an evaluation by explicit import.

## Context and Problem Statement

The [combined evaluation](00026-test-coverage.md) must run in a
[standalone checkout](00009-split-monorepo.md) without starting KIAO.
Some code runs only in browser scenarios. For example, Vitest reaches none of
the EPUB reader's statements while Playwright opens a book and checks its text.
Developers and agents need to know which run contributed to a percentage.

## Considered Options

* Start a temporary KIAO stack on every combined evaluation.
* Automatically reuse the latest compatible Playwright run when one exists.
* Record Playwright separately and import a chosen report explicitly.

## Decision Outcome

We chose **explicit import**. The [coverage commands](../../../bin/architecture/README.md#test-coverage)
give the same default scope in a fresh checkout and in one with earlier browser
results. A separate run uses temporary stores. An import verifies the application,
test and fixture inputs, records the selected scenarios and adds compatible hits
to the standalone counters. The evaluation retains both runs' provenance.

### Consequences

* Developers can reuse one standalone run to inspect several browser selections.
  They must retain the desired browser profile and name it when querying or publishing.
* A filtered run leaves its unselected cases visible. Locations that cannot be matched
  remain gaps. The standalone denominators stay comparable.
* The ordinary dependency check needs neither a browser nor a running KIAO stack.
