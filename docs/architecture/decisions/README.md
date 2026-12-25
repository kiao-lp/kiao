---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Architecture decision records

This directory records structural choices for shared contracts and individual KIAO containers.
See the [global constraints](../contraintes.md) for the rules in force and the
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

Take the next ID (`00029`), place the record in this directory and add its entry to this
index using the skill's conventions.

File-store V001–V018 references describe retired migration history. For current delivery,
read the [2026-10-20 baseline and upgrade procedure](../../../migrations/cutover-2026-10-20.md).

## Index

### [00001 — Worker owns play loop and Manual Live countdown.](00001-worker-plays-board.md)

**Read when:** run ends on tab close; countdown parked; stop run; notice wording; suspend on interrupt.

### [00002 — One person owns system everywhere KIAO runs.](00002-one-person-owns-system.md)

Client authorization exception superseded by [00016](00016-owner-access-from-every-application.md);
the other ownership rules remain applicable.

**Read when:** sandbox; isolation; bypass permissions; trusted folder; confirmation; reader role; scope not sandbox.

### [00003 — Machine outfitting is toolbox library with shipped catalogue.](00003-toolbox-library.md)

**Read when:** install JDK; install node; install python; new MCP server; tool byte cost; ledger; handshake probe; 202 install job.

### [00004 — Boards merge service and screen versions field by field.](00004-board-merge-on-run.md)

**Read when:** board overwritten; concurrent edit; conflict; two writers; stale write; pre-write check.

### [00005 — Dashboard builds shell and plugins as separate modules.](00005-dashboard-assembled.md)

**Read when:** shared module; import map; tree-shaking; capability; plugin imports plugin; @ant-design/icons; new plugin; register plugin; file resolution; toolbar tab; first match wins.

### [00006 — Turns go through HarnessDriver port; Claude CLI is one implementation.](00006-harness-driver-port.md)

Read this when adding a harness driver, working on turn lifecycle or streaming, or testing
without a harness CLI on PATH.

### [00007 — Muse is third harness via serve host per turn.](00007-muse-third-harness.md)

**Read when:** Muse; Spark; sandbox; approval; staged config; skills symlink; quota unavailable; untrusted workspace.

### [00008 — Compaction per card; continue forks chat per card.](00008-compact-and-fork.md)

**Read when:** compact; continue; fork; shared conversation; chain cost; fork failed; branched from; play order; chain; next task; folder mismatch; column play; move right; Done column; chain across columns; chat field; delete conversation.

### [00009 — Pub holds base KIAO without outward references.](00009-split-monorepo.md)

**Read when:** personal code in pub; outward reference; hostname; standalone repo; subtree split; old monorepo path.

### [00010 — Codex turns own descendants until subreaper confirms cleanup.](00010-codex-process-ownership.md)

**Read when:** orphan Codex; Node launcher; turn cancellation; worker death; setsid; double fork; stop and resume.

### [00011 — Pi resolves worker-owned profiles; sessions stay conversation-owned.](00011-pi-execution-profiles.md)

**Read when:** Pi; execution profile; provider connection; profile fork; deferred message.

### [00012 — Assemblies configure named migration streams; baselines retire history.](00012-named-file-migration-streams.md)

**Read when:** migration stream; migration source; history purge; baseline; ledger reset; migration delivery.

### [00013 — Boards have toolbar panel separate from documents.](00013-board-panel.md)

**Read when:** board panel; board replaces document; panel route; expanded node editor.

### [00014 — Worker groups code into cohesive packages within families.](00014-worker-package-cohesion.md)

**Read when:** new worker package; import cycle; driver boundary; code cohesion; where to put code; new package; internal/; second binary.

### [00015 — Decision records use MADR and its optional native metadata.](00015-madr-decision-records.md)

**Read when:** new decision; decision metadata; MADR; decision skill; decision format.

### [00016 — Every application uses the owner's full access.](00016-owner-access-from-every-application.md)

**Read when:** owner account; files_user; files_reader; listening client; default roles; public registration; reader roots; server authentication.

### [00017 — Agentic resources are independent Git projects managed with APM.](00017-apm-agentic-resources.md)

[00028](00028-shared-resource-publications.md) supersedes the storage and release rules. Runtime ownership and installation follow the [agentic resource runtime reference](/docs/solution-design/agentic-resources.md).

**Read when:** agentic resources; APM; agent repository; Git publication; task_execution; immutable configuration.

### [00018 — Agent publications supply skills to their turns.](00018-agent-packages-deliver-skills.md)

**Read when** skill delivery, agent dependencies, skill versions, plugin skill mapping, legacy skills in the store or home.

### [00019 — AI tasks report their completion status in the final reply.](00019-ai-task-completion-status.md)

Read this when an agent chooses the status of its task, or when changing how a task result
is recorded and passed to successors.

### [00020 — Typed Hybridflow values open in a compact form.](00020-typed-hybridflow-value-form.md)

Read this when choosing form controls for typed board or workflow values, Value cards
or task outputs, or switching between the form and JSON.

### [00021 — KIAO Coder carries shared development guidance.](00021-agent-development-documentation.md)

**Read when:** reconsidering documentation placement, skill delivery or how decisions link to working rules.

### [00022 — Agents request structured input at the end of a turn.](00022-conversation-forms.md)

**Read when:** changing how agents request forms, receive typed answers or resume a task after a human reply.

### [00023 — Nx orchestrates builds and Conformance checks dependency boundaries.](00023-nx-conformance.md)

Read this when changing build orchestration, standalone checks, project boundaries,
dependency rules or cohesion and coupling measures.

### [00024 — Each assembly owns its dependency definition.](00024-assembly-dependency-definitions.md)

Read this when changing the definition, inventories, graph projection or documentation consumers.

### [00025 — Each boundary declares how to treat unlisted imports.](00025-boundary-scope.md)

Read this when defining open and closed scopes, coverage gaps or CI verdicts.

### [00026 — Combined evaluations retain test coverage with the dependency snapshot.](00026-test-coverage.md)

Read this when changing test coverage, the combined evaluation history or the detailed reports used by agents.

### [00027 — Playwright coverage enters an evaluation by explicit import.](00027-playwright-coverage.md)

Read this when changing the standalone test scope, browser instrumentation or the reuse of Playwright results.

### [00028 — Publishing agentic resources from a shared Git repository.](00028-shared-resource-publications.md)

Read this when deciding which revision publishes a package in a subdirectory,
or when exporting a catalogue and its APM locks to a standalone checkout.
