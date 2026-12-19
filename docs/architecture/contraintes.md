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

Base KIAO must build, run and remain readable without references to personal files, paths or infrastructure.

- **details** [Assembly inputs](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/architecture.md) · [Repository boundaries](/AGENTS.md#this-tree-never-points-outside-itself)

### C-002 — Reference packages

Keep shared npm packages directly under `reference/<package>`.

- **expresses** [`build_npm_project`](/bin/build-reference.sh)

### C-003 — Installation ownership

Each installation, including the Docker image, has one user who owns the system.

- **details** [Installation owner](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/protocol.md#requests-and-authorization)

### C-004 — Application access

All applications use the owner's account with full access and the explicitly assigned `files_user` role on protected routes.

- **details** [Authentication and roles](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/protocol.md#requests-and-authorization)

### C-005 — Toolbox installations

Toolbox clients may request only deployment-defined recipes by ID.

- **details** [Installation requests](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/toolbox.md)

### C-006 — File-store migrations

Keep migration histories separate by stable source ID and retire scripts only through a checked baseline transition.

- **details** [Source identity](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-file-store-migrations/references/contract.md#configuration-and-identity) · [Ledger](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-file-store-migrations/references/contract.md#execution-and-ledger)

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

- **details** [Folder representations](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/concepts.md#répertoire-de-travail)

### C-011 — Pi profiles

Boards carry Pi profile IDs while installation paths and credentials stay on the executing worker.

- **details** [Profiles and secrets](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/pi.md#profiles-and-secrets)

### C-012 — AI task completion

The runner reads one optional `task-status` block in the final reply, defaults to `done` and advances only on success.

- **details** [Completion and succession](/agentic-resources/skill-hybridflow/references/execution/runs.md)
- **enforces** [`TaskCompletionStatus`](/operation/worker/internal/hybridflow-runner/boards/task_status.go)

## Agents and skills

### C-013 — Agentic resources

Keep agents, shared skills and MCP packages in separate Git/APM repositories and pin assembly commits in `agentic-resources.json`.

- **details** [Resource lifecycle](/agentic-resources/skill-kiao-agentic-resources/references/kiao.md)

### C-014 — Execution provenance

Conversations retain their selected publication, and `hybridflow-store` records its commit and resolved settings in each immutable `task_execution`.

- **details** [Publication snapshots](/agentic-resources/skill-kiao-agentic-resources/references/runtime.md#package-delivery-and-harness-binding) · [Execution records](/operation/hybridflow-store/docs/solution-design/schema.md#v036--gitapm-resources-and-execution-provenance)

### C-015 — Skill delivery

The published agent's APM package supplies the skills for its turns.

- **details** [Harness binding](/agentic-resources/skill-kiao-agentic-resources/references/runtime.md#package-delivery-and-harness-binding)

## Development

### C-016 — Architecture and solution design

Keep implementation choices in solution designs so architecture stays independent of them.

- **details** [Architecture](README.md) · [Solution designs](../solution-design/README.md)

### C-017 — Development documentation

Package nonconfidential guidance shared across containers in the relevant skill and keep other guidance with its owner.

- **details** [Documentation placement](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-documentation/SKILL.md)

### C-018 — Interface design

Apply KIAO Developer's `kiao-ui-design` skill when designing, changing or reviewing Dashboard, plugin and native interfaces.

- **details** [Interface design rules](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-ui-design/SKILL.md)

### C-019 — Decision format

Use MADR 4.0.0 with optional native metadata and catalogue extensions for KIAO decisions.

- **details** [MADR](/agentic-resources/skill-code-adjacent-architecture/references/madr.md) · [Catalogue extensions](/agentic-resources/skill-code-adjacent-architecture/references/extensions.md)
