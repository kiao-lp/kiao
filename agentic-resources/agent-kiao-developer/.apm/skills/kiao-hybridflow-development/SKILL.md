---
name: kiao-hybridflow-development
description: Implement or review KIAO Hybridflow boards, graph synchronization, chain execution, task data, conversations, agent snapshots, execution packages, harnesses, Pi profiles, session continuation, turn transport, approvals and forms across Dashboard, runner and store.
---

# Hybridflow development

Use the [design index](/docs/solution-design/README.md) for service boundaries and the [worker protocol](/docs/solution-design/protocol.md) for shared HTTP and WebSocket conventions.

Use [`hybridflow`](/agentic-resources/skill-hybridflow/SKILL.md) for board authoring, playback and the final reply contract. Use `kiao-agentic-resources` for agent publication and package delivery.

## Boards and chain execution

| Change | Read |
| --- | --- |
| Board terminology, links, graph, gateways, synchronization, claims or working directories | [Boards, flow nodes and interactions](references/interactions.md) |
| Chain playback, terminals or task completion | [Chain runs](references/chain-runs.md) |
| Task inputs, exports or data passing | [Structured task data](references/structured-task-data.md) |
| Named examples, isolated execution, campaigns, comparisons or verdicts | [Card tests](references/card-tests.md) |

For implementation details, see [Dashboard panels](/exchange/dashboard/docs/plugins/hybridflow/README.md), [playback](/operation/worker/docs/playing-board.md) and the [store schema](/operation/hybridflow-store/docs/schema.md).

## Conversations and turns

| Change | Read |
| --- | --- |
| Free and task conversations, attachments, folders, forks or session continuation | [Conversation API](references/conversations.md) and [stored records and traces](/operation/worker/docs/conversation-folder.md) |
| Agent publications, draft snapshots, package delivery or execution provenance | [Agentic resource flows](references/agentic-resources.md) |
| Agent definitions, harness options or quotas | [Agents and harnesses](references/harnesses.md) |
| Pi profiles, secrets or session lifecycle | [Pi profiles](references/pi.md) and [qualification checks](/operation/worker/docs/pi-qualification.md). See the [original proposal](/docs/solution-design/proposals/pi-harness-plan.md) for rationale. |
| WebSocket messages, subscriptions or reconnection | [Socket frames](references/socket-frames.md) |
| Reply blocks or refusals | [Turn replies](references/turn-replies.md) |
| Permissions, approvals, messages during a turn or stopping a turn | [Turn control](references/turn-control.md) |
| Agent questions, JSON Schema forms or structured answers | [Conversation forms](references/conversation-forms.md) |

For implementation details, see [Dashboard conversations](/exchange/dashboard/docs/plugins/hybridflow/conversations.md) and [worker conversations](/operation/worker/docs/conversations.md).
