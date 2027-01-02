---
document:
  status: APPROVED
  role: PRIMARY_SOURCE
status: active
scope: project
---

# Architecture principles

Use these principles to weigh options that meet the [global constraints](constraints.md).
Each principle keeps a two-digit identifier from `P-01` through `P-99`.
The [decision catalogue](decisions/README.md) explains individual choices.

## Business rules and technical solutions

### P-01 — Independence of business rules

People should be able to understand, test and change business rules independently of
the technical details of the tools that implement them.

#### Intent

Business rules and tools evolve at different rates. Keeping them separate makes the rules
easier to read and limits the impact of technical changes, even when only one tool is in use.

#### Implications

- Express rules in the language of the domain. Keep communication protocols, storage
  formats and execution details in the integrations that handle them.
- Test the rules without requiring the underlying tools to run. Allow time to design and
  maintain the boundaries that make this possible.

### P-02 — Interchangeability of solutions

When several solutions could reasonably meet the same need, make it possible to switch
between them without changing the shared logic, while keeping each solution's distinctive
features accessible.

#### Intent

Interchangeability preserves freedom of choice and makes new solutions easier to adopt.
An overly restrictive abstraction can hide useful innovations and cost more to maintain
than the flexibility it provides.

#### Implications

- Identify credible alternatives. Define the common contract from the guarantees the
  use case requires and run the same conformance tests against each implementation.
- Keep technical differences inside each implementation. Expose additional features as
  optional capabilities. If a use case requires one of those capabilities, only solutions
  that provide it are interchangeable for that use case.
- Review the abstraction periodically and whenever it blocks a useful feature. Weigh
  the value of being able to switch against the cost of maintaining the contract,
  integrations and tests.

### P-03 — Reuse what already exists

Reuse existing operations, contracts, rules, and models across the system.

#### Intent

Sharing operations, contracts, rules, and models lets a single improvement benefit every use
and keeps contexts concise and focused. If the two principles conflict, P-02 (preserve
interchangeability) takes precedence over P-03.

#### Implications

1. When assessing a new need, look across the entire system for elements that meet it fully
   or in part.

2. Consider using existing operations, contracts, rules, or models as they are, consolidating
   them, or extracting common elements. Adapt and centralize them as needed. Assess how concise
   the extracted component would be, regardless of the effort required to adapt it.

3. Decide straightforward cases directly or start the interactive architecture decision
   process.
