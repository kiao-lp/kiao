---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# worker solution design

worker owns the document store, harness execution and machine tooling behind Dashboard.
Start with the [service README](../../README.md) for its purpose and access contract.
The [central solution design index](/docs/solution-design/README.md) links to
cross-container designs and the shared decision index.

| Design | Read when |
| --- | --- |
| [Components](./components.md) | Reviewing package boundaries, execution ports, callbacks or state ownership. |
| [Request lifecycle](./request-handling.md) | Changing middleware, logging or shutdown. |
| [Operational state](./state.md) | Changing state isolation, persistence, process locking or legacy adoption. |
| [Store scope](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/document-store.md#kiao-files) | Changing `.kiao-files`, automatic-pass exclusions or declaration seeding. |
| [Config documents](../../../../agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/config-documents.md) | Changing allowed state documents, validation or save listeners. |
| [Endpoints](./endpoints.md) | Adding or calling an HTTP endpoint. |
| [Conversations and turns](./conversations.md) | Working on harnesses, permissions, forks or turn execution. |
| [Turn control protocol](../../../../agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/turn-control.md) | Changing approval channels or Claude's input lifecycle. |
| [Conversation files](./conversation-folder.md) | Reviewing persisted metadata, transcripts and turn traces. |
| [Playing a board](./playing-board.md) | Changing chain runs, retries, usage limits or board marking. |
| [Muse driver](./muse-driver.md) | Changing Muse protocol handling, state ownership, event order or process lifecycle. |
| [Recovering stalled turns](./quiet-turns.md) | Configuring retries, measuring silence and limiting recovery to one fork. |
| [File actions](/agentic-resources/agent-kiao-developer/.apm/skills/file-actions/references/design.md) | Changing manifest routing or provider integration across DCMS. |
| [The toolbox](./toolbox.md) | Installing runtimes and MCP servers or selecting turn equipment. |
| [Configuration](./configuration.md) | Changing environment variables or migration source configuration. |
| [Build, run and code map](./build-code-map.md) | Building, testing or locating a source file's responsibility. |

The [KIAO architecture decision catalogue](/docs/architecture/decisions/README.md) contains
worker and cross-container decisions.
