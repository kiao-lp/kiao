---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# worker wire protocol

Use [shared transport, types and access](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/protocol.md).
For worker-side changes, see [adding an endpoint](ADDING-AN-ENDPOINT.md).

## Topics

### [Files](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/files.md)
Read when: working with file, folder, or disk endpoints.
Every file and folder call: listing, reading with resume, uploading, moving, copying, deleting with link fixes, and the duplicate and size reports with deduplication.

### [Document indexes and search](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/search-indexes.md)
Read when: touching document conversion, reindexing, or search.
How binary documents become searchable siblings, when an index is written or left alone, how to reindex a path, and the query language search understands.

### [Staging and the import gate](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/staging-import.md)
Read when: working on uploads, review flows, or sensitive-data rules.
Uploading into a hidden staging area, reviewing and importing from it, and the seeded import-gate rules Dashboard runs in the browser over every imported text.

<a id="config-documents-and-git"></a>
### [Config documents](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/config-documents.md)
Read when: persisting UI state, changing plugins or switching runners.
The four JSON documents, allowed names, validation and save effects.

### [Git](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/git.md)
Read when: working on version control.
Status, staging, commit, push, pull, consolidation and Git result semantics.

<a id="file-actions-media-and-the-toolbox"></a>
### [File actions](/agentic-resources/agent-kiao-developer/.apm/skills/file-actions/references/contract.md)
Read when: adding a file action or integrating a provider.
Descriptors, applicability, provider routing and operation results.

### [Media](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/media.md)
Read when: saving video segments or handling encoding jobs.
Segment validation, ffmpeg requirements, output files and job polling.

### [The toolbox](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/toolbox.md)
Read when: managing installs, harness availability or MCP servers.
Inventory, registration and asynchronous install and uninstall jobs.
[Harness release checks and update jobs](docs/solution-design/toolbox.md).

<a id="agents"></a>
### [Agents and harnesses](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/harnesses.md)
Read when: working on the harness dropdown, quota display, model lists, or sign-in.
Which harness CLIs a deployment offers and what each one can do, the usage windows and options endpoints, and how the host's CLI is signed in from the panel.
The [harness retry endpoint](docs/solution-design/endpoints.md) reads and saves the
[stalled turn policy](docs/solution-design/quiet-turns.md) for one harness.

### [Harness attachments and conversations](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/conversations.md)
Read when: working on chats, attachments, or session branching.
Attaching files to a turn, and conversations: the durable thread a turn belongs to, its fixed folder and harness, patchable defaults, archiving, and forking with or without the session.
For the fork request’s optional `effort` and `task` fields and recovery, see the [conversation registry](docs/solution-design/conversations.md).

### [Playing a board](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/chain-runs.md)
Covers chain-run endpoints, board marking, worker container profiles, script logs and the terminal registry for script attempts and standalone shells.
How a board is played without a browser: starting a run on a flow node, what each flow node type does, how usage limits and retries wait, and how answers are filed and marked.

### [Board store requests](/operation/hybridflow-store/README.md)

Worker forwards board, flow node and workflow requests under `/hybridflow-runner` to the
configured store. The store document defines their payloads and responses.

### [Socket frames](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/socket-frames.md)
Read when: opening the socket, routing frames, or resyncing after reconnect.
The tab socket's mechanics: frame classes and routing, every client and server frame, the turn flows with their contractual orderings, and subscriptions that never own a turn.

### [Turn replies and refusals](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/turn-replies.md)
Read when: rendering replies, background work, or handling refusals.
A reply as an ordered block list with delegations beneath it, why thinking blocks are empty, the background roster, and every refusal code a client branches on.

<a id="manual-live"></a>
<a id="between"></a>
<a id="questions"></a>
<a id="withdrawing-bypass"></a>
### [Driving a turn](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/turn-control.md)
Read when: answering permission cards, interrupting turns, or changing modes.
Driving a turn: permission relay with manual and manual-live, saying something mid-turn, asking the user questions, withdrawing bypass, and the turn lifecycle from spawn to sweep.

### [Pi execution profiles](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/pi.md)
Profiles, secrets, model capabilities, native sessions, deferred messages and Pi settlement.
