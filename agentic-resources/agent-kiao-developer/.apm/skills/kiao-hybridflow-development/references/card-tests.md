---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Card tests

The **test definition** travels with a Script or AI flow node in `tests`.
It contains a card-scoped ID, unique name, optional input and context overrides,
an optional container profile, automatic expectations and optional AI evaluation
criteria in `expect.criteria`. A field patch replaces the list. Test edits use
the card revision. Copies carry definitions and start with empty history.
[Wire types](/reference/kiao-worker/src/card-test-types.ts)

A **campaign** is operational evidence keyed by card and campaign ID. It saves
selected test identities, repetitions, variants, evaluator selection and the card
revision. Hybridflow accepts at most one active explicit campaign per card.
A single run reserves its named test and appears in the same history as a
one-attempt campaign. Removing a definition deletes its single-run history.
An explicit campaign keeps its recorded trials until the card is deleted.

The worker prepares each test and variant from one board read. The store reserves
the campaign against that card revision. A variant inherits card settings and can
override the model, the published commit of the card agent, or both. The worker
interleaves variants by repetition and runs trials serially. The card's settings
and workflow state keep their normal lifetime.

```mermaid
sequenceDiagram
    actor Client as Dashboard or MCP
    participant Worker
    participant Store as hybridflow-store
    participant Target as Script engine or AI harness
    participant Evaluator as Optional AI evaluator
    Client->>Worker: Start saved examples and variants
    Worker->>Store: Reserve campaign against card revision
    Worker-->>Client: Campaign ID
    loop Each planned attempt
        Worker->>Store: Record started attempt
        Worker->>Target: Script or task prompt with fixture and effective settings
        Target-->>Worker: Observed evidence and usage
        Worker->>Store: Save target evidence and automatic verdict
        opt Evaluator and criteria available
            Worker->>Evaluator: Observed evidence and author criteria in fresh turn
            Evaluator-->>Worker: Verdict and reason
            Worker->>Store: Save separate evaluation
        end
    end
    Client->>Worker: Read attempts or compare saved configurations
```

An **attempt** records the definition, rendered AI prompt or script, effective context
and configuration, output, timing and reported cost. Context overrides are applied
to a temporary copy of the board or workflow values. Script configuration records
resolved card environment overrides with referenced credential values masked. Execution
uses the existing folder and profile. It takes no play claim, prepares no workflow folders,
sends no successor event, attaches no conversation to the workflow and applies no exports.

Each AI attempt opens a new archived conversation bound to the chosen publication and
resolved harness settings. Its callback credential cannot access Hybridflow routes.
The task prompt and the card's output contract reach the tested agent. Test expectations
and evaluator criteria stay outside the tested turn. Tests record explicit
`task-status` values and default to `done`. A form request is an execution error.

The optional **evaluator** uses another published agent on the same worker with its own
archived conversation and manual tool permissions. Its verdict, reason, configuration
and reported costs have their own fields. Missing evaluators and invalid evaluation
replies leave the automatic and manual verdicts available. Interrupted campaigns keep
target evidence already recorded. The owner's manual verdict attaches to a completed
attempt ID and can coexist with either kind of check.

## Comparing configurations

The comparison matches tests by saved ID across two variants of the same or different
campaigns on one card. The case fingerprint covers the fixture, inherited values and
expectations. When both fingerprints exist and differ, the comparison flags the changed
case separately. A regression is a lower pass rate for the selected verdict source or a
higher execution error rate for the same case.

The **pass rate** uses passed and failed verdicts from the chosen source. The **execution
error rate** uses all finished attempts. Pending and missing verdicts have separate
counts. Duration and cost compare mean values where reported, with sample counts and
ranges for each side. The cost measures the tested execution. Evaluator cost sits in
the evaluation evidence. Distinct outputs count complete recorded AI replies after
trimming surrounding whitespace, or complete script stdout. The count measures variation
in the recorded text. It does not measure semantic similarity.

## API

Use the `/hybridflow-runner/boards/{handle}/flow-nodes/{id}` prefix.

| Method and suffix | Result |
| --- | --- |
| `GET` card or `PATCH` card with `tests` | Read or replace saved definitions. |
| `GET /tests/{test}` | Definition, effective profile and latest single run with staleness. |
| `POST /tests/{test}/run` | HTTP 202 with the new attempt. Optional `revision` and `containerProfile` assert the requested configuration. |
| `PATCH /tests/{test}/verdict` | Record a manual verdict with `attemptId`, `verdict` and optional `note`. |
| `POST /test-campaigns` | HTTP 202 with a campaign for `testIds`, `repetitions`, optional `revision`, `variants`, and `evaluator`. At most 10 repetitions, 8 variants including the card and 40 attempts. |
| `GET /test-campaigns` | Recent campaigns and single runs, newest first. Continue with `?before=` and the returned `nextBefore`. |
| `GET /test-campaigns/{campaign}` | Saved plan, progress and compact attempt records. |
| `GET /test-attempts/{attempt}` | Full evidence for one attempt on the card. |
| `POST /test-comparison` | Read-only comparison. Send `baseline` and `candidate` with `campaignId` and `variantId`. The optional `verdict` selects `automatic`, `manual` or `evaluator`. |

Only the worker uses the store's internal evidence routes. Use the card's assigned
runner when it has one. The card timeout bounds scripts, AI turns have a 30-minute
deadline and evaluator turns have a three-minute deadline. After a worker interruption,
unfinished reservations expire and the saved evidence remains readable. Changes to
the definition, source, context or resolved configuration can mark a single run stale.

[User guide](/docs/user-manual/hybridflow/card-tests.md)
