---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Test a Script or AI card

Use `board_put_test` with a card link as `id` and a named `definition`.
For example, this definition tests a script using the card's profile.

```json
{
  "name": "Sample count",
  "input": {"count": 3},
  "variables": {"environment": "sample"},
  "expect": {
    "output": {"count": 3},
    "schema": {"type": "object", "required": ["count"]},
    "cel": ["output.count == input.count"],
    "exitCode": 0
  }
}
```

Use `expect.status` with `done`, `blocked` or `error` for an AI card.
CEL expressions also have access to `input`, `board`, `workflow`, `context`, `role`,
`output`, `exitCode` and `status`. Each expression must return a boolean. JSON
equality ignores object key order and treats arrays as ordered.

1. **Read the profile and test ID** with `board_list_tests`. The effective container
   profile is the card's unless the test supplies `containerProfile`. An empty string
   selects the worker host. The selected profile can have access to external systems.
2. **Run the saved example** with `board_run_test`, passing `testId`. Optionally pass
   the observed `ifMatch` and effective `containerProfile` to require that selection.
   The call returns an attempt promptly. Draft cards are eligible.
3. **Read the evidence** with `board_get_test`. Follow `attempt.state` until it
   finishes. The observed output, logs or reply, mismatches, timing and effective
   configuration live in `attempt`. A true `stale` calls for a new run.
4. **Record a person's verdict** through `board_review_test` with the completed
   `attemptId`, `verdict` of `passed` or `failed` and optional note. Use the
   owner's connection for this tool.

Pass the same test ID to `board_put_test` to replace its definition. Use
`board_delete_test` to remove the definition and its single-run history. Campaigns retain their snapshots. Linked cards,
workflow data and workflow conversations keep their existing state when the
test runs. Each AI attempt uses a fresh conversation.

## Repeat and compare

1. Use `board_start_test_campaign` with `testIds` and `repetitions`. Pass the observed
   card revision as `ifMatch` when runs must start from that revision. The card configuration
   runs first in each repetition. For an AI card, each extra entry in `variants` can supply a
   `model`, an `agentCommit` from the card agent's published versions, or both.
2. Optionally set `expect.criteria` on each test and choose a separate published agent
   as `evaluator: { agentId, harness, profileId }` when launching the campaign. Omit
   `profileId` for the harness default. Each completed attempt with criteria can receive
   a distinct evaluation, with its reason and execution provenance.
3. Use `board_list_test_campaigns` to discover campaigns and single runs. Pass `nextBefore`
   as `before` for older runs. Follow progress with `board_get_test_campaign`. Pass a
   returned `attemptId` to `board_get_test_attempt` for the script or prompt, fixture,
   effective configuration, output and verdicts.
4. Use `board_compare_test_campaigns` with `baseline` and `candidate`, each containing
   `campaignId` and `variantId`. The default `automatic` verdict source works with or without
   an evaluator. Use `manual` or `evaluator` to compare those verdicts separately. An
   unavailable evaluator leaves a missing verdict and preserves the original result.

The worker runs up to 40 attempts per campaign, at most 10 repetitions per example and
configuration. Launch from the runner assigned to the card. Results remain independent
of playback and each AI attempt has a fresh conversation. The tested agent receives the
task prompt and its card output contract. The evaluator alone receives the test criteria
and expectations in an AI prompt.
