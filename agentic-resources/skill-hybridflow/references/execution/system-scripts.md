---
document:
  status: APPROVED
  role: PRIMARY_SOURCE
---

# Scripts

Keep `type: "system-script"` for every language. Choose `scriptType` according to the source
in `script`. The default `system` runs `/bin/sh`, `python` runs `python3` and `nodejs` runs `node`.
Set `timeoutSeconds` to a positive integer. A new card defaults to 300 seconds.

Set `containerProfile` to a worker execution profile ID or omit it to use the worker host.
For Python, the profile supplies the Python environment, including installed packages.
Set `workingFolder` to a DCMS link or context reference for local imports. It defaults to
the DCMS root. The optional `environment` map contains variable names and value templates.
Use credential references such as `{{credential.PROJECT.NAME.secret}}` only in those values.
Patching the map replaces all entries. Send `{}` to clear it.

Create the card with `board_add_cards`. Set at most one successor in `onSuccess.flowNodes`.
Each `routes` entry pairs a unique exit code from 0 to 255, written as a decimal string in
`condition`, with that successor in `flowNode`. This batch sends exit code 7 to a Human card.

```json
{
  "handle": "reviews",
  "flowNodes": [
    {
      "key": "check",
      "type": "system-script",
      "title": "Check report",
      "script": "printf 'Needs review\\n'\nexit 7\n",
      "timeoutSeconds": 20,
      "onSuccess": { "flowNodes": ["@review"] },
      "routes": [{ "condition": "7", "flowNode": "@review" }]
    },
    { "key": "review", "type": "human", "title": "Review report" }
  ]
}
```

A matching exit code selects the successor. With an empty route list and one linked successor,
exit code 0 follows that link. An otherwise unmatched 0 ends the chain. An unmatched nonzero
exit or a timeout marks the card `error`, even if it printed a result.

## Pass a result to the next card

By default the output is `{"exitCode":7}` with the actual code. To export data, select a
[schema Value](../structured-data.md) in `outputType` and print exactly one fenced `output`
block to **stdout**. For example, this Python script exports a revision.

```python
import json
print("```output", json.dumps({"revision": "abc123"}), "```", sep="\n")
```

Set a successor's environment to `{"REVISION":"{{input.revision}}"}` or read
`input.revision` in a CEL route. The exported JSON replaces the exit-code object. The actual
code still selects the route and appears in the terminal. A script without `outputType`
ignores fences. With a schema, a missing block works only if the schema accepts the
exit-code object. An invalid schema prevents launch. Invalid, duplicate or incomplete
blocks and a truncated stdout fail the card. Keep **all stdout within 16 KiB** and send
progress to stderr. Export only non-sensitive data. The board stores successful outputs.

## Check and run

Use `board_get_card` to read the saved configuration. Send its revision as `ifMatch` to
`board_patch_card` when editing. Use `board_check_card` for Play eligibility and
`board_add_cards(validateOnly=true)` for batch structure and exit-code validation.

Start with `run_start(handle, id)` using the script card ID, or reach it through a predecessor.
Use `run_inspect` with the run ID to follow playback. `run_control(action="stop")` cancels the
script and its subprocesses. To retry an interrupted or failed script, call `run_start` directly
on its card, omitting `predecessorId`.

Use `run_script_logs(id)` on the worker that ran the script. Each recorded attempt in `scripts`
includes its card ID in `flowNode`, its result, the exit code for a normal exit and any error.
Each output stream retains up to 16 KiB and has a truncation flag when capped. Use the
[HTTP endpoint map](../api-curl.md) when the MCP is unavailable.
