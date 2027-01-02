---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-12-21
tags: ["architecture", "test-coverage", "playwright"]
triggers: ["coverage:e2e", "--playwright", "browser coverage", "testCoverage"]
---

# 00021 — Evaluations include Playwright coverage only on explicit import.

## Context and Problem Statement

Some code runs only in browser scenarios. In the EPUB trial, Vitest reached none of
the reader's statements while Playwright opened a book and checked its text.
The [combined evaluation](00020-test-coverage.md) must also work in a
[standalone checkout](../constraints.md#c-001--standalone-distribution) without a running KIAO stack.
When should browser hits count, and how can readers identify the scenarios behind a percentage?

## Considered Options

* **A1. Run Playwright with every evaluation.** Start a temporary KIAO stack, collect browser
  coverage during the scenarios and merge those hits with the standalone counters before
  publishing.
* **A2. Reuse the latest compatible browser run automatically.** Search saved Playwright
  reports for matching application, test and fixture inputs. Merge the newest match and record
  its provenance. Use standalone results alone when none matches.
* **A3. Import a selected browser report explicitly.** Record scenarios separately with
  `npm run coverage:e2e`. Pass `--playwright PATH` to an evaluation, check the inputs and
  merge matching hits while recording the selected scenarios.

## Decision Outcome

We chose **A3** because the [coverage commands](../../bin/architecture/README.md#test-coverage)
then use the same default scope in a fresh checkout and one with saved browser results.
Only the separate browser run starts a temporary stack. An import retains the provenance
of both runs.

### Consequences

* Developers can reuse one standalone run to inspect several browser selections.
  They must retain the desired browser profile and name it when querying or publishing.
* A filtered run leaves its unselected cases visible. Locations that cannot be matched
  remain gaps. The standalone denominators stay comparable.
* The ordinary dependency check needs neither a browser nor a running KIAO stack.
