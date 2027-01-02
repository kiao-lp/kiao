# Constraints

C-001 — Base KIAO must build, run, support its own security checks and remain readable without
references to personal files, paths or infrastructure.
C-002 — Keep shared npm packages directly under `reference/<package>`.
C-003 — Each installation, including the Docker image, has one user who owns the system.
C-004 — All applications use the owner's account with full access and the explicitly assigned `files_user` role on protected routes.
C-005 — Toolbox clients may request only deployment-defined recipes by ID.
C-006 — Keep migration histories separate by stable source ID and retire scripts only through a checked baseline transition.
C-007 — Dashboard and the runner must use the same `hybridflow-store` instance.
C-008 — Worker controls playback and Manual Live permission deadlines even when no browser is connected.
C-009 — Compaction is independent of `continue`, which forks the conversation for the next AI task.
C-010 — Distinguish the task folder (`settings.folder`, DCMS link or expression), the DCMS-relative conversation folder (`folder`) and the absolute working directory passed to the harness.
C-011 — Boards carry Pi profile IDs while installation paths and credentials stay on the executing worker.
C-012 — The runner reads one optional `task-status` block in the final reply, defaults to `done` and advances only on success.
C-013 — Locate packaged agents, skills and MCP tools by catalogue-relative path and deliver their validated APM sources and locks from one selected Git commit.
C-014 — Conversations retain their selected publication, and `hybridflow-store` records its commit and resolved settings in each immutable `task_execution`.
C-015 — The published agent's APM package supplies the skills for its turns.
C-016 — Keep shared data concepts and flows with their contracts in the relevant development skill.
Keep other solution-independent architecture in `/architecture/`, even for one
container, and reserve `/docs/solution-design/` for global design.
C-017 — Keep local designs and guides directly under `<container>/docs/` and link to project
references from the skills that use them.
C-018 — Apply KIAO Developer's `kiao-ui-design` skill when designing, changing or reviewing Dashboard, plugin and native interfaces.
C-019 — Use MADR 4.0.0 with optional native metadata and catalogue extensions for KIAO decisions.
C-020 — Use a **machine-readable definition** of containers, components and expected dependencies
to check observed dependencies automatically and report internal cohesion and external
coupling separately.
C-022 — Business rules must depend on explicit contracts, with adapters isolating the
rules from infrastructure implementations.
C-023 — Every shared contract must have one identifiable, authoritative definition.
Components that use their own representations must generate them from that
definition or check them against it.
C-024 — Each consumer of an optional extension must define how it behaves when the provider
is unavailable and remain usable without it.
C-025 — Assign a clear owner and lifetime to each of three kinds of state — managed
documents, operational state and presentation state. Moving a document, restarting
a task or changing a view must preserve the meaning of the other two kinds of state.
C-026 — Set the lifetime of each service identity and each turn credential according to
its purpose.
C-027 — The working directory identifies the task's context. Check filesystem access and
execution permissions independently, without inferring either from that directory.
