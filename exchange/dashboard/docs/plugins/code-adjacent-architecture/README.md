---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Architecture

The `code-adjacent-architecture` plugin contributes the **Architecture** toolbar panel.
[Using the panel](../../../../../docs/user-manual/dcms/files.md#architecture) covers navigation,
search and source management.

## Sources

The folder button opens **Architecture sources** over the same toolbar tab, including in
a side column. Both views select the same register. Each tab reads its own source list
on first use and saves edits through the [shared JSON writer](../../core/files/disk-sync.md).

| Tab | Source list in `kiao-user-config/` | Each path names |
| --- | --- | --- |
| Decisions | `decisions.json` | A folder containing one Markdown file per decision |
| Constraints | `constraints.json` | A Markdown register like [Global constraints](/docs/architecture/contraintes.md) |
| Principles | `principles.json` | A Markdown register like [Architecture principles](/docs/architecture/principes.md) |
| Evaluations | `evaluations.json` | A v1 dependency report or project definition |

Each list is a JSON array. Paths start at the DCMS root. An optional name gives the source
a searchable alias. Otherwise the file or folder name serves as the alias.

```json
[
  { "path": "docs/architecture/contraintes.md", "name": "main" }
]
```

A missing list starts empty. Dropping a decision file adds its folder. Dropping a register
adds that file. Removing a source only changes the list.

## Evaluation sources

The [source adapter](../../../src/plugins/code-adjacent-architecture/evaluations/sources.ts) resolves DCMS paths. A project's
`architecture.json` and `dist/architecture/report.json` locate one another.
The [combined evaluation](/bin/architecture/README.md#test-coverage) at
`dist/architecture-with-tests/report.json` shares the same definition and has its own history.
For a custom location, set `path` to the report and `definition` to the definition.
The definition's folder anchors source links. A standalone report uses its
own folder. See the [checkout's source list](/kiao-user-config/evaluations.json).

The active view checks metadata every five seconds and reloads changed snapshots.
It shows a newer definition or an unfinished check separately from the
[published result and history](/bin/architecture/README.md#visual-inspection-and-history).
The [reader](../../../src/plugins/code-adjacent-architecture/evaluations/model.ts) accepts a definition without a report and keeps
each evaluation's resolved elements, rules and evidence together. The
[map](../../../src/plugins/code-adjacent-architecture/evaluations/scene.ts) groups links by container and shows the most severe
state in each group. The matrix retains the direct endpoints and all contracts.

To add measurements, emit numeric fields or `null` in the report's per-element
`scores`, or set the source's optional `metrics` path to a JSON file like this one.

```json
{
  "inputs": "copy revision.inputs from the corresponding report",
  "scores": { "worker.runner": { "complexity": 17 } }
}
```

Use existing element IDs and distinct metric names. The adapter joins a supplementary
file only to **Latest** and only when the input digests match. Embed measurements in
the report to keep them in history. Cohesion, coupling and the five test ratios use
percentages in the interface. Other values retain their source units. Thresholds only
filter the chart. The optional `testCoverage` section supplies suite status, skipped
tests, provenance and the selected element's file counts. Older reports remain readable.
When opening a historical coverage report, the adapter also reads **Latest** to
[check comparability](../../../src/plugins/code-adjacent-architecture/evaluations/model.ts). A different test scope or an unavailable
comparison leaves the historical counters visible with a warning.
An [explicit Playwright import](/bin/architecture/README.md#playwright-coverage)
adds a suite with the selected scenarios, omissions and instrumentation gaps.
The panel reads this selection from the evaluation snapshot.

## Reading records

- **Decisions** use the filename prefix for the ID and the first H1 for the title.
  See the [MADR conventions](/agentic-resources/skill-code-adjacent-architecture/SKILL.md).
- **Constraints and principles** use one H3 per entry, such as `### C-001 — Short title`
  or `### P-01 — Short title`. An H2 groups entries. Headings inside code fences are ignored.
  A link uses the entry heading to [open the passage](/agentic-resources/skill-markdown-passage-link/SKILL.md).
  Dragging a row supplies the whole document.
- The four columns show the **date, ID, title and status**. Only root YAML fields supply
  `date`, `status` and `tags`. They apply to every entry in a file. Missing values stay blank.
  A malformed header leaves the filename and headings usable.

Search matches all words across ID, title, tags, status and source name. For grouped entries
it also searches the category and first paragraph. Refresh reads the selected source list
and its documents again. A failed source leaves the other results available.
