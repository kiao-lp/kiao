---
document:
  status: APPROVED
  role: PRIMARY_SOURCE
---

# Architecture preliminaries

## Scope

We reserve **architecture** for solution-agnostic documentation. We use **solution design**
for documentation that is solution-specific, supports implementation reviews, or provides
implementation guidance.

Architecture documentation is kept in this directory. Global solution designs involving
multiple systems are stored in [solution-design](../solution-design/README.md). Each
system-specific solution design is stored within its corresponding container, under
`.../docs/solution-design`, and referenced from the central
[solution-design index](../solution-design/README.md).

Within Dashboard, a component's design belongs in its `docs/solution-design/`, whether
the component lives in `src/core/`, `src/kit/` or `src/plugins/`. Choose the primary
owner of the behavior; its design may also describe callers, dependencies and adapters.
The Dashboard and central indexes link to these component indexes. Shared conventions,
application assembly and designs with several owners stay at the Dashboard level.
Dashboard decision records stay centralized in its `docs/solution-design/decisions/`.

The scope determines ownership: a document about one container belongs with that container;
a document spanning containers belongs in the global solution design area. Keep one authoritative
copy and link to it. Package READMEs, API references and user instructions remain beside the
code or in their respective manuals; their design rationale belongs in the relevant solution design.

All references within this repository must resolve within it when opened independently.
Use document-relative links or DCMS links rooted at this repository's root, without a monorepo prefix
or traversal outside the repository. See the
[documentation decision](../solution-design/decisions/00060-direct-solution-design-and-reference-packages.md).

## Solution designs

The [solution design index](../solution-design/README.md) is the entry point for the implemented
solution, proposed changes, implementation reviews and decision records. It links to global
designs and to each container's local documentation.

## Domain concepts

The [DCMS concept catalog](./data/dcms-concept-catalog.md) defines documents, content, the DCMS root
and DCMS links.
Documents are the central information artifacts managed by DCMS; content has an intended
publication or distribution purpose.

For flow nodes, cards, tasks, gateways, agentic resources, agents, harnesses and the working
directory, see the [Hybridflow concept catalog](./data/hybridflow-concept-catalog.md).

The [agentic resource flows](./data/agentic-resources.md) follow **definitions, publications and
execution resources** through source repositories, caches and harness binding.
