---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Solution design decision records

Use this index to find an arbitration, its status and the working reference in its outcome.
Global records live here. Container decisions live in the owning container's
`docs/solution-design/decisions/`. For placement and the working-reference rule, read the
[KIAO documentation skill](/agentic-resources/agent-developer/.apm/skills/kiao-documentation/SKILL.md).

## Maintaining the catalogue

Use [kiao-adr](/agentic-resources/skill-kiao-adr/SKILL.md) for the format, authoring and
catalogue maintenance rules. This base catalogue uses chronological, consecutive,
five-digit IDs starting at `00001`, shared across the global and container-local
directories linked below. Its sequence is independent of other catalogues.
After a deletion or move out of this catalogue, close numbering gaps and update all
references together. These numbering conventions belong to this repository.

## Adding a decision

Take the next ID (`00050`), in this directory for a global decision or in the owning
container's decision directory. Add its entry to this index using the skill's conventions.

File-store V001–V018 references describe retired migration history. For current delivery,
read the [2026-10-20 baseline and upgrade procedure](../../../migrations/cutover-2026-10-20.md).

## Index

### [00001 — Store configuration lives in kiao-user-config.](00001-store-config-folder.md)

**Read when:** store configuration; config/; value providers; file templates.

### [00002 — Worker owns play loop and Manual Live countdown.](00002-worker-plays-board.md)

**Read when:** run ends on tab close; countdown parked; stop run; notice wording; suspend on interrupt.

### [00003 — Tasks add running, interrupted, draft; only ready plays.](00003-running-interrupted-draft.md)

**Read when:** card status; running card; stopped turn; draft; Play missing; stale running.

### [00004 — One person owns system everywhere KIAO runs.](00004-one-person-owns-system.md)

Client authorization exception superseded by [00039](00039-owner-access-from-every-application.md);
the other ownership rules remain applicable.

**Read when:** sandbox; isolation; bypass permissions; trusted folder; confirmation; reader role; scope not sandbox.

### [00005 — Machine outfitting is toolbox library with shipped catalogue.](00005-toolbox-library.md)

**Read when:** install JDK; install node; install python; new MCP server; tool byte cost; ledger; handshake probe; 202 install job.

### [00006 — Boards merge service and screen versions field by field.](../../../exchange/dashboard/docs/solution-design/decisions/00006-board-merge-on-run.md)

**Read when:** board overwritten; concurrent edit; conflict; two writers; stale write; pre-write check.

### [00007 — Tags are words on documents; store maps colours.](00007-tags-are-words.md)

**Read when:** new tag; tag colour; rename tag; grey tag; tag picker; paste across instances.

### [00008 — Dashboard builds shell and plugins as separate modules.](../../../exchange/dashboard/docs/solution-design/decisions/00008-dashboard-assembled.md)

**Read when:** shared module; import map; tree-shaking; capability; plugin imports plugin; @ant-design/icons; new plugin; register plugin; file resolution; toolbar tab; first match wins.

### [00009 — Task body is description sent; answers file separately.](00009-task-body-and-log.md)

**Read when:** description; log; replay; follow-up question; title as prompt; empty card; retry sends.

### [00010 — Turns go through HarnessDriver port; Claude CLI is one implementation.](../../../operation/worker/docs/solution-design/decisions/00010-harness-driver-port.md)

Read this when adding a harness driver, working on turn lifecycle or streaming, or testing
without a harness CLI on PATH.

### [00011 — Wire, routes, UI say agent; old paths aliased.](00011-wire-says-agent.md)

Superseded by [00037](00037-harness-and-workflow-agent.md).

**Read when:** claude path; agent name; capability registry; workflowSettings.agent; old env var; alias drift.

### [00012 — Worker plays several boards; runs named and persistent.](00012-named-runs.md)

**Read when:** second run; named run; restart; forget; resume; workflows panel; card played twice.

### [00013 — Archive writes card to dated markdown beside board.](../../../exchange/dashboard/docs/solution-design/decisions/00013-archive-task-to-markdown.md)

Superseded by the [current board archive design](/exchange/dashboard/docs/solution-design/plugins/hybridflow/board-ui.md).

**Read when:** delete card; archive; tidy board; Done column; chat cleanup; name taken.

### [00014 — DCMS link repair respects token boundaries.](00014-leading-slash-links.md)

**Read when:** rename rewrote prose; bare path; contents[].path; V007; relative markdown link; template::; unit::; migration rewrite; substring replace; assets/; stack trace in note; shell snippet rewritten.

### [00015 — Uploads staged hidden for review before store entry.](00015-upload-staging.md)

**Read when:** upload folder; review upload; safe import; unsafe import; sweep; git-ignored upload; subsidiary.

### [00016 — Sensitivity rules store-owned JSON, matching in browser.](00016-import-gate-store-owned.md)

**Read when:** sensitive data; regex rule; false positive; new category; criticality; underline shape; deleted category returns.

### [00017 — Muse is third harness via serve host per turn.](../../../operation/worker/docs/solution-design/decisions/00017-muse-third-harness.md)

**Read when:** Muse; Spark; sandbox; approval; staged config; skills symlink; quota unavailable; untrusted workspace.

### [00018 — Kiao image embeds PostgreSQL and store; override refused.](00018-image-serves-own-boards.md)

Superseded by [00041](00041-shared-hybridflow-containers.md).

**Read when:** image boards; remote override; named volume; trust auth; service token; bind mount modes.

### [00019 — Compaction per card; continue forks chat per card.](00019-compact-and-fork.md)

**Read when:** compact; continue; fork; shared conversation; chain cost; fork failed; branched from; play order; chain; next task; folder mismatch; column play; move right; Done column; chain across columns; chat field; delete conversation.

### [00020 — Worker installs bundled skills into edited store.](../../../operation/worker/docs/solution-design/decisions/00020-skills-move-to-store.md)

Superseded by [00043](00043-agent-packages-deliver-skills.md).

**Read when:** skill not loading; agent home skills; staged Muse skills; marker; untrusted workspace; strace; new skill; edit a skill; ~/.claude/skills; digest mismatch.

### [00021 — Boards become HybridFlow: hybridflow-ui, hybridflow-store, hybridflow.](00021-hybridflow-rename.md)

**Read when:** tasks-board; workflows-service; taskboard skill; old env var; old API prefix; vault secret; V001-V012 history.

### [00022 — Cards add user-only blocked status off-board waiting.](00022-blocked-status.md)

**Read when:** blocked card; waiting on; pink card; not playable; waiting-refresh mirror; Blocked column.

Superseded by [00046](00046-ai-task-completion-status.md).

### [00023 — Board cards are flow nodes on every layer.](00023-flow-nodes-not-tasks.md)

See [Hybridflow concepts](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/concepts.md)
for the distinction between a flow node and its card.

**Read when:** task vs flow node; Shutdown; Scheduler; Human card; task-templates; clipboard kind; wire break.

### [00024 — Boards are one canvas; columns and backlog removed.](00024-board-is-one-canvas.md)

**Read when:** column; backlog; rank; move route; canvas; fractional rank; three faces; board format; column order; task identity; paste board; clipboard; nextColumnTitle.

### [00025 — Bookmarks are ordered JSON entries with title, link and note.](00025-bookmarks-json.md)

**Read when:** bookmark note render; edit bookmark; percent-encoded link; old bookmarks.md; rendered note; bookmark; kept at hand; panel list; bookmark identity; link out of store.

### [00026 — Pub holds base KIAO without outward references.](00026-split-monorepo.md)

**Read when:** personal code in pub; outward reference; hostname; standalone repo; subtree split; old monorepo path.

### [00027 — Boards are boards; executions are chain runs.](00027-chain-run-rename.md)

**Read when:** workflow word; chain run; board content; run logs; workflow-runs dir; old path alias; WorkflowRunner; workflow vs run; workflows panel; protocol 15; workflow face; boardSpots; WorkflowView.

### [00028 — Codex turns own descendants until subreaper confirms cleanup.](../../../operation/worker/docs/solution-design/decisions/00028-codex-process-ownership.md)

**Read when:** orphan Codex; Node launcher; turn cancellation; worker death; setsid; double fork; stop and resume.

### [00029 — Assemblies supply extra skill sources at runtime.](00029-runtime-skill-sources.md)

Superseded by [00043](00043-agent-packages-deliver-skills.md).

**Read when:** additional skills; skill source; assembly skill; source conflict; skill provenance.

### [00030 — Pi resolves worker-owned profiles; sessions stay conversation-owned.](00030-pi-execution-profiles.md)

**Read when:** Pi; execution profile; provider connection; profile fork; deferred message.

### [00031 — Assemblies configure named migration streams; baselines retire history.](00031-named-file-migration-streams.md)

**Read when:** migration stream; migration source; history purge; baseline; ledger reset; migration delivery.

### [00032 — Boards have toolbar panel separate from documents.](../../../exchange/dashboard/docs/solution-design/decisions/00032-board-panel.md)

**Read when:** board panel; board replaces document; panel route; expanded node editor.

### [00033 — Agents publish immutable versions captured by conversations.](00033-agent-publications.md)

Superseded by [00040](00040-apm-agentic-resources.md).

**Read when:** agent publication; agent archive; task provenance; agent version; managed agent; standing instructions; briefing; agents panel; card names engine; no foreign key; deleted agent.

### [00034 — Worker groups code into cohesive packages within families.](../../../operation/worker/docs/solution-design/decisions/00034-worker-package-cohesion.md)

**Read when:** new worker package; import cycle; driver boundary; code cohesion; where to put code; new package; internal/; second binary.

### [00035 — Architecture, solution designs and reference packages have distinct homes.](00035-direct-solution-design-and-reference-packages.md)

Placement provisions superseded by [00049](00049-agent-development-documentation.md).

**Read when:** architecture terminology; solution design; documentation ownership; implementation review; container design; global design location; reference package path; standalone repository; portable links.

### [00036 — Decision records use statement and owner, never title.](00036-decision-statement-owner.md)

Superseded by [00038](00038-madr-decision-records.md).

**Read when:** new decision; decision status; decision owner; decision statement.

### [00037 — Harness names execution tooling; agent names a managed workflow definition.](00037-harness-and-workflow-agent.md)

The current agent definition is recorded in [00044](00044-agent-and-harness-vocabulary.md).

**Read when:** agent ambiguity; harness terminology; platform field; driver naming; conversation metadata upgrade; published agent configurations.

### [00038 — Decision records use MADR and its optional native metadata.](00038-madr-decision-records.md)

**Read when:** new decision; decision metadata; MADR; decision skill; decision format.

### [00039 — Every application uses the owner's full access.](00039-owner-access-from-every-application.md)

**Read when:** owner account; files_user; files_reader; listening client; default roles; public registration; reader roots; server authentication.

### [00040 — Agentic resources are independent Git projects managed with APM.](00040-apm-agentic-resources.md)

**Read when:** agentic resources; APM; agent repository; Git publication; task_execution; immutable configuration.

### [00041 — Containers and installed runners can share an online hybridflow-store instance.](00041-shared-hybridflow-containers.md)

**Read when:** shared catalogue; Docker remote boards; local runners; online collaboration.

### [00042 — A dedicated service manages agents as runtime Git/APM repositories.](00042-runtime-agent-resource-manager.md)

**Read when:** agent installation; agent deletion; Node agents; agentic-resource-manager; dependency repository delivery; prepared deployments; executable agent storage; KIAO_AGENTIC_RESOURCE_MANAGER_URL; KIAO_AGENTIC_DEPENDENCIES_PATH.

### [00043 — Agent publications supply skills to their turns.](00043-agent-packages-deliver-skills.md)

**Read when** skill delivery, agent dependencies, skill versions, plugin skill mapping, legacy skills in the store or home.

### [00044 — Agents assemble resources and harnesses execute turns.](00044-agent-and-harness-vocabulary.md)

Read this when naming agentic resources, their composition or the tooling that executes turns
and exposes model and permission options.

### [00045 — The harness receives the working directory as an absolute path.](00045-working-directory.md)

Read this when naming task folder settings, stored conversation paths or the working directory
passed to a harness.

### [00046 — AI tasks report their completion status in the final reply.](00046-ai-task-completion-status.md)

Read this when an agent chooses the status of its task, or when changing how a task result
is recorded and passed to successors.

### [00047 — Typed Hybridflow values open in a compact form.](../../../exchange/dashboard/docs/solution-design/decisions/00047-typed-hybridflow-value-form.md)

Read this when choosing form controls for typed board or workflow values, Value cards
or task outputs, or switching between the form and JSON.

### [00048 — KIAO Coder owns the design rules for KIAO interfaces.](00048-kiao-ui-design.md)

Read this when creating or revising a panel, form, action, list or tooltip.

### [00049 — KIAO Coder carries shared development guidance.](00049-agent-development-documentation.md)

**Read when:** reconsidering documentation placement, skill delivery or how decisions link to working rules.
