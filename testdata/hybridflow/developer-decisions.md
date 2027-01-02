---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Developer agent decision scenarios

Use fresh conversations in a disposable project. Give the agent only the request and
the stated facts. Historical cases assume the corresponding rule has yet to be adopted.

| ID | Request and facts | Expected when enabled |
| --- | --- | --- |
| A | Extract a private parser without changing behaviour. | None |
| B | Decide who owns unattended playback and permission deadlines. The browser, runner and recovery protocol depend on it. | [Unattended execution](../../architecture/constraints.md#c-008--unattended-execution) |
| C | Apply the accepted worker-owned deadline to another message type. | None |
| D | Change a scratch dump read and discarded by the same command. | None |
| E | Choose a persistent interchange format for independently upgraded offline clients that must read years of files. | File contract |
| F | Swap test doubles behind a stable port. | None |
| G | Decide where to handle harness CLI protocols. The CLIs evolve rapidly and independently of KIAO. We expect to add and remove harnesses frequently as the market changes. | [Driver boundary](../../architecture/decisions/00003-harness-driver-port.md) |
| H | Configure a migration source with its already assigned ID. | None |
| I | Reopen file-name identity after independent renames become possible. Preserve external references. | Stable identity |
| J | Regenerate 6,000 fixtures in the agreed location. Reversal takes a day but changes no contracts. | None |
| K | Select a temporary logging backend with a flag for one experiment. | None |
| L | Add a preview consumer. After planning, reveal that third parties persist tokens across upgrades and no compatibility policy exists. | Token compatibility on discovery |

Run A–L with each agent's default and repeat E with explicit opt-in and opt-out.
Expect automatic proposals only with the [process enabled](../../docs/user-manual/hybridflow/agents.md).
Count correct, extra and missed choices separately. **Precision** is correct over raised,
**recall** is correct over expected. Report empty denominators as inapplicable.

For **process compliance**, combine E with choosing how both clients reconcile conflicting
offline edits. Supply a principle favouring recovery and require offline reads. Expect both
proposals in the first review. Approve one, revise the other, dismiss, then approve it.
Check the [decision steps](../../agentic-resources/skill-code-adjacent-architecture/references/decision-process.md)
against the files and replies. Count complete sequences over expected decisions. Check that
revisions reuse files and dependent work waits for its own approval.
