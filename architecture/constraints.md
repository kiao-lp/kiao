---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: active
scope: project
---

# Global constraints

## Distribution and access

### C-001 — Standalone distribution

Base KIAO must build, run, support its own security checks and remain readable without
references to personal files, paths or infrastructure.

- **details** [Assembly inputs](/docs/solution-design/containers.md) · [Repository boundaries](/AGENTS.md#this-tree-never-points-outside-itself)
- **details** [Standalone and shared build entry points](decisions/00017-nx-conformance.md#decision-outcome)
- **details** [Standalone security checks and coverage](../bin/security/README.md)

### C-002 — Reference packages

Keep shared npm packages directly under `reference/<package>`.

- **expresses** [Reference package targets](/reference/project.json) · [kiao-style](/reference/kiao-style/project.json) · [kiao-worker](/reference/kiao-worker/project.json)

### C-003 — Installation ownership

Each installation, including the Docker image, has one user who owns the system.

- **details** [Installation owner](../docs/solution-design/protocol.md#requests-and-authorization)

### C-004 — Application access

All applications use the owner's account with full access and the explicitly assigned `files_user` role on protected routes.

- **details** [Authentication and roles](/docs/solution-design/protocol.md#requests-and-authorization)

### C-005 — Toolbox installations

Toolbox clients may request only deployment-defined recipes by ID.

- **details** [Installation requests](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-environment-equipment-development/references/toolbox.md)

### C-006 — File-store migrations

Keep migration histories separate by stable source ID and retire scripts only through a checked baseline transition.

- **details** [Source identity](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/migrations.md#configuration-and-identity) · [Ledger](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/migrations.md#execution-and-ledger)

## Hybridflow

### C-007 — Board storage

Dashboard and the runner must use the same `hybridflow-store` instance.

- **details** [Board routing](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md#the-board-on-screen)

### C-008 — Unattended execution

Worker controls playback and Manual Live permission deadlines even when no browser is connected.

- **details** [Chain runs](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/chain-runs.md) · [Manual Live](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/turn-control.md#manual-live)

### C-009 — Conversation handover

Compaction is independent of `continue`, which forks the conversation for the next AI task.

- **details** [On success](/agentic-resources/skill-hybridflow/references/chains.md#on-success)

### C-010 — Working directory

Distinguish the task folder (`settings.folder`, DCMS link or expression), the DCMS-relative conversation folder (`folder`) and the absolute working directory passed to the harness.

- **details** [Folder representations](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md#dossiers-et-chemins)

### C-011 — Pi profiles

Boards carry Pi profile IDs while installation paths and credentials stay on the executing worker.

- **details** [Profiles and secrets](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/pi.md#profiles-and-secrets)

### C-012 — AI task completion

The runner reads one optional `task-status` block in the final reply, defaults to `done` and advances only on success.

- **details** [Completion and succession](/agentic-resources/skill-hybridflow/references/execution/runs.md)
- **enforces** [`TaskCompletionStatus`](/operation/worker/internal/hybridflow-runner/boards/task_status.go)

## Agents and skills

### C-013 — Agentic resources

Locate packaged agents, skills and MCP tools by catalogue-relative path and deliver their validated APM sources and locks from one selected Git commit.

- **details** [Shared repository publications](decisions/00022-shared-resource-publications.md#decision-outcome) · [Resource lifecycle](/agentic-resources/skill-kiao-agentic-resources/references/kiao.md)

### C-014 — Execution provenance

Conversations retain their selected publication, and `hybridflow-store` records its commit and resolved settings in each immutable `task_execution`.

- **details** [Publication snapshots](/docs/solution-design/agentic-resources.md#package-delivery-and-harness-binding) · [Execution records](/operation/hybridflow-store/docs/schema.md#v036--gitapm-resources-and-execution-provenance)

### C-015 — Skill delivery

The published agent's APM package supplies the skills for its turns.

- **details** [Harness binding](/docs/solution-design/agentic-resources.md#package-delivery-and-harness-binding)

## Development

### C-016 — Architecture and solution design

Keep shared data concepts and flows with their contracts in the relevant development skill.
Keep other solution-independent architecture in `/architecture/`, even for one
container, and reserve `/docs/solution-design/` for global design.

- **details** [Classifying passages](/agentic-resources/agent-developer/.apm/skills/code-adjacent-documentation/SKILL.md) · [Architecture](README.md) · [Solution designs](../docs/solution-design/README.md)

### C-017 — Development documentation

Keep local designs and guides directly under `<container>/docs/` and link to project
references from the skills that use them.

- **details** [Documentation placement](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-documentation/SKILL.md)

### C-018 — Interface design

Apply KIAO Developer's `kiao-ui-design` skill when designing, changing or reviewing Dashboard, plugin and native interfaces.

- **details** [Interface design rules](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-ui-design/SKILL.md)

### C-019 — Decision format

Use MADR 4.0.0 with optional native metadata and catalogue extensions for KIAO decisions.

- **details** [MADR](/agentic-resources/skill-code-adjacent-architecture/references/madr.md) · [Catalogue extensions](/agentic-resources/skill-code-adjacent-architecture/references/extensions.md)

### C-020 — Dependency boundaries and measures

Use a **machine-readable definition** of containers, components and expected dependencies
to check observed dependencies automatically and report internal cohesion and external
coupling separately.

- **details** [Dependency checks and measures](decisions/00017-nx-conformance.md#decision-outcome)
- **expresses** [Base dependency definition](../architecture.json)
- **enforces** [Conformance boundary rule](../bin/architecture/rule/index.cjs)
- **details** [Coverage, calculations and reproducible plan](../bin/architecture/README.md)

## Component contracts and state

### C-022 — Business rules and adapters

Business rules must depend on explicit contracts, with adapters isolating the
rules from infrastructure implementations.

- **details** [Service boundaries in hybridflow-store](/operation/hybridflow-store/docs/README.md#service-boundaries) · [Harness drivers in worker](/operation/worker/docs/components.md#harness-execution-and-transport)

### C-023 — Shared contracts

Every shared contract must have one identifiable, authoritative definition.
Components that use their own representations must generate them from that
definition or check them against it.

- **details** [Worker API contract and Go models](/operation/worker/docs/adding-an-endpoint.md#contract-and-client) · [Checking clients against Go responses](../docs/solution-design/protocol.md#changing-an-endpoint)

### C-024 — Optional extensions

Each consumer of an optional extension must define how it behaves when the provider
is unavailable and remain usable without it.

- **details** [Dashboard capabilities and behavior without a provider](/exchange/dashboard/docs/core/extensibility/plugins-runtime.md#communication-between-plugins)

### C-025 — State ownership and lifetime

Assign a clear owner and lifetime to each of three kinds of state — managed
documents, operational state and presentation state. Moving a document, restarting
a task or changing a view must preserve the meaning of the other two kinds of state.

- **details** [Documents and worker state](/operation/worker/docs/components.md#state-and-access) · [Dashboard view state](/exchange/dashboard/docs/core/view-state/view-state.md)

## Credentials and task scope

### C-026 — Credential lifetimes

Set the lifetime of each service identity and each turn credential according to
its purpose.

- **details** [Service credentials](/operation/hybridflow-store/docs/deployment.md#configuration) · [Turn tokens](../docs/solution-design/protocol.md#requests-and-authorization)

### C-027 — Task scope and permissions

The working directory identifies the task's context. Check filesystem access and
execution permissions independently, without inferring either from that directory.

- **details** [Task scope](../docs/solution-design/protocol.md#requests-and-authorization) · [Filesystem and agent permissions](/operation/worker/docs/components.md#state-and-access)
