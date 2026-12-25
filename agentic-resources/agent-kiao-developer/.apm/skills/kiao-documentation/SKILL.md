---
name: kiao-documentation
description: Place, revise or review architecture and development documents and ADRs in the KIAO monorepo.
---

# KIAO development documentation

Classify each passage with `repository-documentation-guidance`, then use the first
matching row. A **container** is an independently deployable application or service.
User manuals have their own entry points.

| Technical reference | Location |
| --- | --- |
| Solution-independent architecture in any TOGAF domain, even for one container | `/docs/architecture/` |
| Global design, including assembly and interactions between containers | `/docs/solution-design/` |
| All documentation specific to one container, including local design and component guides | `<container>/docs/` at its root, without a `solution-design/` subfolder |

For example, define a Hybridflow task's lifecycle in architecture, describe the
worker–store protocol in global design and document the database schema in
`operation/hybridflow-store/docs/`. Link local topics from the container's `docs/README.md`.

Use the [architecture index](/docs/architecture/README.md) for concepts and responsibilities.
The [design index](/docs/solution-design/README.md) leads to shared contracts and each container.

## Skills

Package nonconfidential procedures shared across containers in the relevant skill.
Extract architecture and design from skill references into the locations above.
In `SKILL.md`, state when to read each source. Use DCMS links rooted at the base
repository for project documents and relative links for packaged files. Verify both
from the installed skill. Resolve a leading slash from the base checkout, even
when working inside a container.

## Principles, global constraints and decisions

Use `code-adjacent-architecture` for the three registers and extended MADR 4.0.0.
Keep base ADRs, including container decisions, in `/docs/architecture/decisions/`.
Link **Decision Outcome** to the applicable constraint or working reference.
