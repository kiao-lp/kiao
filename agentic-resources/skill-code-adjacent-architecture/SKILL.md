---
name: code-adjacent-architecture
description: >-
  Consult, write or review architecture principles, global constraints and MADR 4.0.0
  records. When enabled, identify structural choices that are costly to reverse
  and group them for approval before implementation.
---

# Code-adjacent architecture

Keep three distinct architecture registers in the project repository.

| Register | What to record |
| --- | --- |
| Principles | Durable orientations that guide future choices and leave room for trade-offs. |
| Global constraints | Short, binding rules with references to the documentation or code that details, enforces, or expresses them. A rule can have its own record even when its originating decision was never recorded. |
| Decisions | One ADR per structural choice that is costly to reverse, with its context, options and rationale. |

The title of an accepted decision must state the chosen option.

## Project rules

Use the project's supplied architecture. Otherwise consult the applicable registers
where permitted. When the project reserves them for the end of development, defer
all register access, including linked ADRs, until then. Use constraints to exclude
options and principles to weigh the rest. Flag conflicts and resolve them before
proceeding with a conflicting design.

## Automatic decision process

Follow the user's latest instruction for its stated scope, otherwise the agent's default.
When off, handle explicit requests without initiating a decision review.

When on, **look ahead before implementation**. Trace the whole task through affected
contracts, stored data and consumers. Apply three tests to each choice.

1. **Open?** Do constraints and accepted decisions leave a choice, or must one be revisited?
2. **Structural?** Does it durably shape responsibilities, dependencies, contracts or data?
3. **Costly to reverse?** Would undoing it after adoption require substantial work
   such as data migration, compatibility support or coordinated changes?

Check doubtful cases against the code. A new shared file format can pass all three tests.
Applying an accepted format or swapping a private adapter behind a stable contract does not.
Group all qualifying choices for the [decision process](references/decision-process.md).
If any test fails, continue silently. Recheck emerging choices and the final diff for omissions.

## Registers

For direct register work, use the project indexes to locate applicable active
principles, constraints and related decisions.

- Read [principle and constraint registers](references/registers.md) to locate, add, or update
  those records. It defines the shared metadata, fixed headings, and templates.
- Read [principle quality criteria](references/principle-quality.md) only when changing or
  evaluating a principle or the set of principles. Skip this reference when applying existing
  principles to a design or decision.
- Read [MADR 4.0.0](references/madr.md) and [catalogue extensions](references/extensions.md) to
  record or review a decision. Keep existing ADRs as history. A newly accepted ADR may link from
  **Decision Outcome** to a global constraint established by the choice.
