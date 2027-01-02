---
name: kiao-documentation
description: Place and maintain KIAO development documentation. Update architecture after development and verification.
---

# KIAO development documentation

## During development

Use the principles, constraints and structure delivered with KIAO Developer.
Outside that agent, use the [instruction copies](/agentic-resources/agent-kiao-developer/.apm/instructions/).
Keep `/architecture/` closed through verification, including when reviewing choices.

Apply `code-adjacent-documentation` for classification and reader indexes.
The [documentation guide](/docs/developer-manual/Document-Guide.md) illustrates the format.
Use the first matching row for each technical reference.

| Technical reference | Location |
| --- | --- |
| Shared data concepts, flows and contracts for DCMS, Hybridflow (boards, runs and conversations), or environment and equipment | The corresponding `kiao-<partition>-development` skill in KIAO Developer |
| Other solution-independent architecture, even for one container | `/architecture/` at final review only |
| Global design, including assembly, service boundaries and shared protocol conventions | `/docs/solution-design/` |
| All documentation specific to one container, including local design and component guides | `<container>/docs/` at its root, without a `solution-design/` subfolder |

List local guides in the container's `docs/README.md` and shared references in the
[design index](/docs/solution-design/README.md). User manuals have their own indexes.

## Skills

Keep definitions, behavior and procedures together by topic in `references/`.
In `SKILL.md`, state when to read each source. Use relative links for packaged
files and DCMS links for project documents. Verify both from the installed skill.
Resolve a leading slash from the base checkout, even inside a container.

## Final architecture review

1. After **all development, technical documentation and checks** are complete,
   compare the result with the delivered instructions. If no responsibility,
   structure, principle, constraint or structural decision changed, finish
   without opening `/architecture/`.
2. Otherwise consult and update only the affected documents and indexes there.
   Use `code-adjacent-architecture` for the registers and extended MADR 4.0.0.
   Keep ADRs in `/architecture/decisions/`. Record approved choices and link
   **Decision Outcome** to the constraint or working reference.
3. For changes to principles, constraints or structure, follow the
   [deployment procedure](/bin/README.md#deploy-the-kiao-developer-architecture).
   The published copies supply future conversations.
