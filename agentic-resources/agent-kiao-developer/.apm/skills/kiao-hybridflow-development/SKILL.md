---
name: kiao-hybridflow-development
description: Implement or review changes to KIAO's Hybridflow board model, runner, store, conversations, harness integration or execution protocol.
---

# Hybridflow development

| Change | Read |
| --- | --- |
| Hybridflow links, graph, shared terminology, claims or change feeds | [Concepts](/docs/architecture/data/hybridflow-concept-catalog.md), [interactions](/docs/solution-design/partitions/hybridflow/interactions.md) |
| Chain playback, run state or task completion | [Task lifecycle](/docs/architecture/hybridflow-execution.md), [chain runs](/docs/solution-design/partitions/hybridflow/chain-runs.md), [structured task data](/docs/solution-design/partitions/hybridflow/structured-task-data.md) |
| Conversation identity, folders or session continuation | [Conversation API](/docs/solution-design/partitions/conversations/conversations.md) |
| Harness options, quota or profiles | [Harnesses](/docs/solution-design/partitions/conversations/harnesses.md), [Pi profiles](/docs/solution-design/partitions/conversations/pi.md), [Pi qualification](/operation/worker/docs/pi-qualification.md) |
| Agent questions, JSON Schema forms or replies between turns | [Conversation forms](/docs/solution-design/partitions/conversations/conversation-forms.md) |
| Turn transport, rendering or controls | [Socket frames](/docs/solution-design/partitions/conversations/socket-frames.md), [turn replies](/docs/solution-design/partitions/conversations/turn-replies.md), [turn control](/docs/solution-design/partitions/conversations/turn-control.md) |

For implementation details, see [Dashboard panels](/exchange/dashboard/docs/plugins/hybridflow/README.md), [playback](/operation/worker/docs/playing-board.md) and the [store schema](/operation/hybridflow-store/docs/schema.md).

Use `hybridflow` for board authoring, playback and the final reply contract. Use `kiao-agentic-resources` for agent publication and package delivery.
