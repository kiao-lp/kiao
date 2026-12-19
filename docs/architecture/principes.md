---
document:
  status: APPROVED
  role: PRIMARY_SOURCE
status: active
scope: project
---

# Architecture principles

Use these principles to weigh options that meet the [global constraints](contraintes.md).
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

#### Application in KIAO

Hybridflow decides when a task may start, stop or finish. Each harness driver translates
its own protocol. [ADR 00006](decisions/00006-harness-driver-port.md) shows how to test
the lifecycle of a turn without installing Claude Code.

**Check** — If Claude Code changes its protocol, can we adapt its driver while leaving
the task rules intact?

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

#### Application in KIAO

Harnesses share a contract for executing turns. Pi also supports deferred messages
through the optional [`HarnessDeferred` interface](/operation/worker/internal/hybridflow-runner/harnesses/driver.go).
For interactive turns, [ADR 00007](decisions/00007-muse-third-harness.md) rules out
`muse exec` because it cannot relay requests for approval.

**Check** — Can we integrate a compatible harness without changing the shared logic
and use a new capability it offers without requiring every other harness to support it?
