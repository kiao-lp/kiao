---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Test a Script or AI card

Open **Tests** between **Options** and **Result**. You can test a card while its
status is **Draft**. The workflow keeps its status, result, conversations and variables
during a single run or a campaign.

1. **Add a named example.** Enter a unique name and any JSON input, context variables
   or expectations. Use `{{input.field}}` and `{{context.field}}` in the AI prompt or
   script environment to read the example data. Context variables override workflow
   values for this attempt. On an ungrouped card, they override board values.
2. **Check the profile under the test name**, then choose **Run test**. The test can
   inherit the card's profile or select another profile, including **Worker host**.
   Code and agents can write files or call external services with that profile's access.
3. **Open the attempt** to read the expected and observed values, discrepancies,
   stdout and stderr or the AI reply, elapsed time and any reported cost. Expand
   **Execution configuration** to see the runner, profile and, for AI, agent publication
   and resolved harness settings. You can **record a manual verdict** alongside
   the checks, with a note.
4. **Repeat the test after a relevant edit.** An **Out of date** label identifies
   evidence from an earlier definition or configuration. Open **History** to find
   previous runs. A copy or template instance starts with the same definitions and an empty history.

## Run a campaign

1. Choose **Run campaign** in **Tests**. Select the saved examples and enter **repetitions
   per test**. Hybridflow runs each selected example with the card configuration. On an AI card,
   choose extra models or earlier publications of the card agent to run the same examples with
   those settings. The limit is 10 repetitions and 40 attempts per campaign.
2. To add an **AI evaluator**, enter **AI evaluation criteria** in the relevant test definitions,
   then select a separate published agent in **Run campaign**. The evaluator reads the criteria,
   expected values and observed response in its own conversation. Open the attempt to see
   its identity and reason. An attempt can also carry a manual verdict and automatic checks.
3. Open a campaign in **History** to follow its progress or inspect an attempt. The record
   includes the saved example, script or prompt, effective settings, observed evidence, duration
   and reported cost. An AI attempt uses a new archived conversation every time. The worker can
   finish a campaign after you close Dashboard.
4. Choose **Compare** and pick a baseline and a candidate. You can compare two configurations
   in one campaign or compare earlier and later runs of a script or prompt. Select the verdict
   source to see success rates for the automatic checks, manual verdicts or AI evaluator.
   The table counts execution errors separately and shows changes in mean duration and cost
   when both sides have measurements. The distinct-output count shows how many recorded outputs
   differed across repeated attempts.

An **unavailable evaluator** leaves its own status in the attempt. Automatic checks,
manual verdicts, durations and reported costs still support comparison. A missing verdict
or cost is omitted from that metric. A **case changed** label identifies a test whose fixture,
effective context or expectations changed between the two runs.

Delete a test to remove its single-run history. Campaign records retain their saved examples
until the card is deleted.

## Script example

Set the script environment variable `COUNT` to `{{input.count}}`. Use this shell
source, then create a test with input `{"count":3}` and expected exit code `0`.

```sh
printf '{"count":%s}\n' "$COUNT"
```

Set **Expected JSON output** to `{"count":3}`. For a range check, enter
`output.count >= input.count` under **CEL conditions**. You can also enter a JSON
Schema for the output. Scripts with a card output schema use the card's fenced
`output` block convention. Without a card schema, a test accepts a fenced block,
JSON on stdout, or the exit-code object when the script writes plain logs.

Change the expected JSON to `{"count":4}` and run again to see a failed check and
the actual value. A timeout or unavailable interpreter produces an execution error.
Use stderr for progress when testing structured stdout. Stdout and stderr are capped
at 16 KiB each.

## AI example

Select a published agent. Write a prompt such as “Return the given label as JSON in
an output block. The label is {{input.label}}.” Use `{"label":"sample"}` as input,
`{"label":"sample"}` as expected JSON and **done** as expected AI status.
Each run opens a fresh, archived conversation. The turn receives the prompt and
the card's output format. The worker checks test expectations after the reply.

Set the expected AI status to **blocked** to see a failed check when the agent
returns **done**. A refused turn, harness failure or form request appears as an
execution error. An example that needs a person’s interpretation can omit explicit
checks and use a manual verdict. Set an output schema or CEL conditions when the
result has rules you can check automatically.

[Use tests through MCP](/agentic-resources/skill-hybridflow/references/execution/card-tests.md)
