---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Principle and global constraint registers

Use the project's architecture entry point to find the two register indexes. When setting them
up, link to both alongside the decision index. Each index identifies its records, covered
directories, ID convention, and scope vocabulary. Follow the project's layout. A new layout
can use sibling `principles/`, `constraints/`, and `decisions/` directories. Register entries link
to the authoritative record files.

## Shared fields

Use one Markdown file per entry. Begin its filename with its stable register ID, followed by a
descriptive slug. Use `ID — Short title` as the H1 and index link label. Keep the ID stable and
link to the record file from other registers.

| Field | Representation |
| --- | --- |
| `status` | Required YAML string at the root. `proposed` is under review, `active` applies today, and `retired` is kept for reference. Follow the project's approval convention before activating a proposal. |
| `scope` | Required YAML string at the root. Use `project` for the whole project, or an identifier declared in the index with its coverage. Global constraints cover the project or a declared assembly. |
| `tags` | Optional YAML list of unique strings for topics and components. |
| `triggers` | Optional YAML list of unique strings naming relevant tasks, behaviours, or code identifiers. These are discovery hints. Determine applicability from scope and the entry itself. |
| `## Statement` | Required. Write one short, self-contained sentence that says what to prefer or what must hold. Include any condition essential to understanding when it applies. |

Keep the field keys, status values, and H2 headings as written here across languages. The title
and body prose can use the project's language. When the project uses `document.status` as well,
it describes the document's publication state while root `status` describes the entry's effect.
Read status and scope from the record. Retain retired records so existing links stay useful.

## Principles

Add `## Intent` immediately after `## Statement`. Explain the outcome the principle advances in
one or two sentences. Use it to guide trade-offs when principles point in different directions.

Example file `P-001-reversible-rollouts.md` in a register using the `P-` prefix.

```markdown
---
status: active
scope: project
tags: [deployment]
triggers: [production rollout, data migration]
---

# P-001 — Prefer reversible rollouts

## Statement

Prefer rollout plans that preserve a practical way to restore service.

## Intent

Limit recovery time when a change behaves differently in production than in testing.
```

## Global constraints

Add `## References` immediately after `## Statement`. Include at least one Markdown list item
in the form `- **role** [Specific target](path)` using one of these roles.

| Role | What the target provides |
| --- | --- |
| `details` | A section that explains application, boundaries, or concrete requirements. |
| `enforces` | Code or tooling that enforces the rule or checks compliance. |
| `expresses` | A specification, declaration, or code element that gives the rule concrete form. |

Use a document heading when available. For source code, link to the file and name the symbol in
the link label. Follow the project's link conventions and verify that every target supports the
statement. Record an established rule as such even if no decision record exists. If an accepted
ADR establishes a new rule, keep the rule here and the rationale in the ADR.

Example file `C-001-public-api-contract.md` in a register using the `C-` prefix.

```markdown
---
status: active
scope: project
tags: [api]
triggers: [public response schema, API version]
---

# C-001 — Maintain public response compatibility

## Statement

Changes to public API responses must preserve compatibility within the same major version.

## References

- **details** [Response compatibility](../api-contract.md#response-compatibility)
- **enforces** [TestPublicResponseSchema](../../service/contract_test.go)
```
