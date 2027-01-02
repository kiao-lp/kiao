---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Hybridflow solution design

Part of the [Dashboard solution design](../../README.md).

The [dependency definition](/architecture.json) identifies the API owner even when
the call passes through a [proxy](/docs/solution-design/views/Flows.md). Hybridflow
uses the [worker runner](/operation/worker/docs/conversations.md)
for conversations, turns and chain runs, and the
[agentic resource manager](/operation/agentic-resource-manager/docs/README.md) to browse,
edit and publish agents. The plugin imports neither service's implementation.

- [Board UI](board-ui.md) : manage panel lifetime, routes, concurrent writes, interchange and geometry.
- [Typed value forms](typed-values.md) : choose renderers for board and workflow values, Value cards and task outputs.
- [Conversations](conversations.md) : work with agent selection, the composer, the socket and transcripts.
- [User guide](/docs/user-manual/hybridflow/README.md) : organize boards and run tasks.
- [Board persistence](/operation/hybridflow-store/docs/README.md) : store boards and use their API.
- [Boards and flow nodes](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md) : follow interactions across services.

Hybridflow manages boards, conversations and published agents in Dashboard. Boards live in
hybridflow-store and open at `/hybridflow/boards/<slug>`.
Free conversations and AI tasks use the same agent catalogue. The selected harness executes
their turns.

The **Tests** tab on Script and AI cards edits the card's named examples with
revision-checked writes. It flushes pending edits before starting a run. **History**
reads single runs and repeated campaigns from the worker, including attempt evidence.
**Compare** requests per-test statistics for two saved configurations.
[Card test contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/card-tests.md)

The [board panel](board-ui.md#routes-and-panel-lifetime) stays mounted when the
user opens a document. The `chatEnabled` flag controls conversations and task execution.

## Two writers, one board

A person can edit while the runner updates status and chat. Keep pure operations
independent of React and pair each gesture with a field-level write. Replacing the
board would discard concurrent work. [Synchronization rules](board-ui.md#writes-and-synchronization)

Keep the [Dashboard codec](../../../src/plugins/hybridflow/boardContent.ts) and the
[worker reader](/operation/worker/internal/hybridflow-runner/boards/board_content.go)
compatible. Accept pasted or handwritten data, skip unreadable entries and supply
missing IDs. Write one normalized shape, omitting empty values.

The runner rereads the board at each chain step, including prompt, successor and shutdown
choices. A task's description and success criteria form its prompt; complexity is planning
information only. Playing preserves the task text and position and records output in its chat.
