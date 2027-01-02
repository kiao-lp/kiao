---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Architecture decision records

This directory records structural choices for shared contracts and individual KIAO containers.
See the [global constraints](../constraints.md) for the rules in force and the
[KIAO documentation skill](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-documentation/SKILL.md)
for where to maintain their working references.

## Maintaining the catalogue

Use [code-adjacent-architecture](/agentic-resources/skill-code-adjacent-architecture/SKILL.md)
for extended MADR 4.0.0 and catalogue maintenance. This base catalogue uses chronological,
consecutive, five-digit IDs starting at `00001`. Its sequence is independent of other catalogues.
After a deletion or move out of this catalogue, close numbering gaps and update all
references together. These numbering conventions belong to this repository.

## Adding a decision

Record a structural choice that is costly to reverse. Link its **Decision Outcome** to the
working reference or the applicable global constraint.

Describe the problem and constraints that distinguish the alternatives. Under
**Considered Options**, label each alternative `A1.`, `A2.` and so on. In at most
40 words per alternative, state its principle and how to apply it. Use the same
labels in the comparison matrix and the outcome.

As soon as an alternative is chosen, state that choice concisely in the H1 and
its matching index entry, even before formal acceptance. Keep the status
`proposed` and **Decision Outcome** pending until acceptance.

Take the next ID (`00024`), place the record in this directory and add its entry to this
index using the skill's conventions.

File-store V001–V018 references describe retired migration history. For current delivery,
read the [2026-10-20 baseline and upgrade procedure](../../migrations/cutover-2026-10-20.md).

## Index

### [00001 — Each KIAO installation has one user, its owner.](00001-one-person-owns-system.md)

**Obsolete.** See [C-003 — Installation ownership](../constraints.md#c-003--installation-ownership)
and the [current application access decision](00010-owner-access-from-every-application.md).

### [00002 — The worker's toolbox installs tools by catalogue ID.](00002-toolbox-library.md)

Read this when changing runtime or MCP installation recipes, job logs, the toolbox
ledger or server registration probes.

### [00003 — Each harness driver translates its own CLI protocol.](00003-harness-driver-port.md)

Read this when adding or removing a harness or adapting to a change in its CLI protocol.

### [00004 — Every harness must run under a Linux subreaper during a turn.](00004-every-harness-must-run-under-a-linux-subreaper-during-a-turn.md)

Read this when adding a harness or investigating orphaned processes, turn cancellation,
worker shutdown or overlapping turns.

### [00005 — Workers resolve Pi profiles per turn and keep sessions per conversation.](00005-pi-execution-profiles.md)

Read this when changing Pi profiles, provider connections or sessions across forks.

### [00006 — The worker tracks migrations by source and verifies retirement baselines.](00006-named-file-migration-streams.md)

Read this when adding migration sources, moving scripts or retiring applied history.

### [00007 — Dashboard opens boards in a dedicated panel alongside documents.](00007-board-panel.md)

Read this when changing board routes, panel placement or the lifetime of node drafts.

### [00008 — The worker groups Go packages by service family and responsibility.](00008-worker-package-cohesion.md)

Read this when placing worker code, connecting service families or resolving import cycles.

### [00009 — KIAO uses MADR 4.0.0 with optional metadata and catalogue extensions.](00009-madr-decision-records.md)

Read this when changing the decision format, metadata or Dashboard parser.

### [00010 — Every application uses the owner's account with full access.](00010-owner-access-from-every-application.md)

Read this when assigning `files_user`, retiring `files_reader` or checking application access.

### [00011 — Each agentic resource has its own Git repository and APM project.](00011-apm-agentic-resources.md)

[00022](00022-shared-resource-publications.md) supersedes the storage and release
rules for catalogued resources. See the [runtime reference](/docs/solution-design/agentic-resources.md).

Read this for the original Git and APM layout and the provenance of a `task_execution`.

### [00012 — Each turn loads skills from the agent's published APM package.](00012-agent-packages-deliver-skills.md)

Read this when tracing the skills a turn receives or resolving conflicting skill versions.

### [00013 — The runner reads task status from the agent's final reply.](00013-ai-task-completion-status.md)

Read this when an agent chooses the status of its task, or when changing how a task result
is recorded and passed to successors.

### [00014 — Dashboard renders typed Hybridflow values with RJSF and Ant Design.](00014-typed-hybridflow-value-form.md)

Read this when choosing form controls for typed board or workflow values, Value cards
or task outputs, or switching between the form and JSON.

### [00015 — KIAO packages shared development guidance in skills by topic.](00015-agent-development-documentation.md)

Read this when deciding where to maintain shared contracts, local designs and decision rationales.

### [00016 — Agents request input by ending a turn with a form.](00016-conversation-forms.md)

Read this when changing how agents request forms, receive typed answers or resume a task.

### [00017 — Nx orchestrates builds and Conformance checks dependency boundaries.](00017-nx-conformance.md)

Read this when changing build orchestration, standalone checks, project boundaries,
dependency rules or cohesion and coupling measures.

### [00018 — Each assembly declares dependencies in its own JSON file.](00018-assembly-dependency-definitions.md)

Read this when changing the definition, inventories, graph projection or documentation consumers.

### [00019 — Unlisted imports block builds in closed scopes and prompt review elsewhere.](00019-boundary-scope.md)

Read this when defining open and closed scopes, coverage gaps or CI verdicts.

### [00020 — On-demand evaluations store test coverage with the dependency graph.](00020-test-coverage.md)

Read this when changing test coverage, the combined evaluation history or the detailed reports used by agents.

### [00021 — Evaluations include Playwright coverage only on explicit import.](00021-playwright-coverage.md)

Read this when changing the standalone test scope, browser instrumentation or the reuse of Playwright results.

### [00022 — KIAO publishes catalogued agentic resources from one validated Git commit.](00022-shared-resource-publications.md)

Read this when deciding which revision publishes a package in a subdirectory,
or when exporting a catalogue and its APM locks to a standalone checkout.

### [00023 — Markdown uses the Hybridflow renderer and a visual subset of board JSON.](00023-hybridflow-in-markdown.md)

Read this when changing how Markdown describes, previews or exports Hybridflow boards,
or when changing the drawing rules shared with the interactive board.
