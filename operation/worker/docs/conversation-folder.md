---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Conversation records and turn traces

One directory per conversation under `<state>/conversations/`, named
`conv-<creation millis>-<4 hex>`, so a listing is
chronological. Two files and a directory, everything `0600` under `0700`:

```
<state>/conversations/conv-1789362157662-8fd5/
├── meta.json         rewritten whole at every turn boundary
├── transcript.jsonl  appended, one JSON record per line
└── turns/            one trace per turn, the last 20 kept
    └── turn-1789362157901-3a1c.jsonl
```

Written by worker, `internal/hybridflow-runner/conversations/conversations.go`. This state directory holds the authoritative copy:
hybridflow-store keeps the boards and names a flow node's chat by its id, but the transcript itself
lives here and nowhere else.

## meta.json

| field | what it is |
| --- | --- |
| `schemaVersion` | `1`. A reader accepts any version it can parse. |
| `id` | the directory name, repeated |
| `title`, `titleSetByUser` | first non-empty line of the first prompt, collapsed and cut at 60 runes, unless a person renamed it |
| `folder` | The conversation folder relative to the DCMS root. Fixed at creation. An empty string selects the root. |
| `harness` | Identifier of the selected harness, fixed at creation |
| `agentVersion` | Captured agent publication or draft snapshot for a task or free conversation. Includes `agentId`, `version`, `name`, `harness`, `model`, `profileId`, `description`, `instructions` (the persona) and `publishedAt`, plus resolved execution settings. Historical conversations may lack a snapshot. |
| `owner` | `anonymous` when unauthenticated |
| `model`, `effort`, `permissionMode`, `thinking` | the settings the **last** turn ran with |
| `sessionId` | the harness's own session, handed back as `--resume` |
| `sessionLost` | the harness refused that resume; the next turn starts fresh |
| `forkPending`, `forkAnchor` | `sessionId` belongs to another conversation, to be replayed with `--fork-session` from that message |
| `archived`, `pinned` | display state, kept server-side so it follows the user between tabs and machines |
| `messageCount` | records a reader will actually be served — compaction adjusts it |
| `createdAt`, `updatedAt` | RFC3339, fixed 3-digit millis, so string order is chronological |
| `runningAt` | set at spawn, cleared at settle. Never sent to a client: liveness is the in-memory turn registry's answer. Its only job is to let startup find a turn the service was killed inside. |
| `lastExitCode` | the process exit code of the last turn, `null` before the first |
| `traceStream` | keep the raw protocol in this conversation's [turn traces](#turnsturn-idjsonl). Off by default, and the only part of a trace that is switched. |

## transcript.jsonl

One record per line, in three roles: `user` (what was typed), `assistant` (a whole reply as one
record), `notice` (a line the service wrote itself — a fork point, a trimmed transcript, an expired
session). The worker updates legacy notices about session loss and transcript trimming when it
reads the transcript. Prompts and replies retain their original wording.

| field | on which record | what it is |
| --- | --- | --- |
| `id`, `at` | all | `msg-<millis>-<4 hex>`, and the time that record was **written** |
| `turnId` | user, assistant | joins the opening prompt, any mid-turn messages and the reply to the same turn. Older records may lack it. |
| `text` | user, notice | the prompt verbatim; empty on a current assistant record |
| `between` | user | said *into* a running turn rather than starting one |
| `attachments[]` | user | `id`, `name`, `size`, `mediaType` — the metadata, never the bytes |
| `blocks[]` | assistant | the reply in the order the model produced it |
| `tools[]` | assistant | legacy: records written before `blocks` existed carry `text` + `tools` and no order |
| `model`, `effort`, `permissionMode` | user, assistant | what that turn ran with, in case the conversation has since changed |
| `agentRef`, `agentVersion`, `playedBy` | user, assistant | managed agent ID, APM release version and published name. Manual turns in task conversations also record these fields. |
| `instructions`, `instructionsComplete` | opening user message | [standing instructions](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/turn-replies.md) prepared for the harness, saved in full and marked complete when present |
| `systemPrompt`, `composedPrompt` | opening user message | recorded copies of the system briefing and composed user prompt |
| `exitCode`, `interrupted` | assistant | the process's own verdict; `interrupted` also marks a turn settled by a stop or by startup |
| `terminal`, `endReason` | assistant | The driver's verdict and diagnostic. A verdict of `failed` can accompany exit code `0`. Dashboard shows the reason alongside partial work on failed turns. |
| `truncated` | any | a cap was hit and something was dropped from this record |
| `sessionAnchor` | assistant | the last native message ID used to fork at a specific point |

A block is one of three kinds:

| `kind` | carries |
| --- | --- |
| `text` | `text` and, when supplied by the harness, `phase` (`commentary`, `partial_answer` or `final_answer` in Codex) |
| `thinking` | `text` — the reasoning. A redacted block carries none, and is kept anyway: that the model thought here is the record. |
| `tool_use` | `name`, `input` (the 80-char chip label), `detail` (the whole input as indented JSON, cut at 4000 runes) |

### Cadence

A turn is exactly two writes, whatever its length: the user's record **before** the spawn — which is
what leaves an interrupted turn something to close at the next startup — and the whole reply after
the exit. Streaming is accumulated in memory and never touches the disk. One extra metadata rewrite
happens when the harness announces its session id, so a machine that dies mid-turn still has something
to resume. A `between` is a third write, filed after the prompt and before the reply.

### Caps

| cap | value | what crossing it costs |
| --- | --- | --- |
| transcript | 8 MiB → 4 MiB target | oldest records dropped and replaced by a notice. The latest turn stays together even when it exceeds the target. |
| user text and composed prompt, per field | 256 Ki characters | the beginning is kept, with an inline marker and `truncated: true` |
| system briefing | 16 Ki characters | the beginning is kept, with an inline marker and `truncated: true` |
| reply blocks | 256 Ki characters | the end is kept, with `truncated: true` |
| tool calls per record | 500 | the newest 500 kept |
| conversations | 500 | creation is refused; nothing is ever deleted on the user's behalf |

## turns/&lt;turn id&gt;.jsonl

The operational half of a turn, which is everything the transcript beside it is right to refuse: how
the process was run, what it wrote to stderr, and — on request — the raw protocol. It would drown a
transcript that is read as a conversation, and nobody rereading a reply wants the argument list the
CLI was spawned with; but when a turn goes wrong it is the only thing that says why, and until it
existed most of it went to a pipe nobody kept.

One file per turn, named by the turn id the transcript's records carry, so a record and the lines
written while it ran join on one key. Written by worker, `internal/hybridflow-runner/conversations/trace/turn_trace.go`.
One JSON record per line, in five kinds:

| `kind` | written by | what it is |
| --- | --- | --- |
| `run` | the hub, **before** the spawn | the turn as it was handed over: `conversation`, `turn`, `harness`, `owner`, the conversation folder (`folder`), the absolute working directory (`workDir`), the absolute DCMS root (`storeRoot`), the settings, `allowBypass`, `session` / `forkSession` / `resumeAt`, `mcpServers[]`, `mcpConfig`, `mcpToken` (whether one was minted, never which), and the play — `playedBy`, `agentRef`, `agentVersion`, `runId`, `flowNodeId`, `board`. A turn that never started still has one, which is the turn it is most worth reading for. |
| `exec` | the driver, after the process exists | `binary`, `path`, `version`, `argv`, `env`, the process working directory (`dir`), `pid`, `skillsPath`, `skills[]`. |
| `stderr` | every turn | one line the harness wrote there, whole. |
| `stream` | only where `traceStream` is on | one frame of the raw protocol, with `dir`: `out` is what the harness said, `in` what was said to it. |
| `note` | the service | something that happened to the turn: a spawn that was refused, a trace that reached its limit. |

Claude's process arguments record the model, effort and appended instructions. Codex's
arguments also include the rendered `mcp_servers` table.

**The trace stores rendered MCP configuration.** Secret values are represented by
their placeholders before substitution.
An offered server's environment and headers keep their keys, and a value only where it is such a
placeholder — anything else reads `<set>`. On top of that the trace scrubs every secret the turn was
given out of everything it writes, whatever the shape: the Codex argument list carries the turn
token by necessity, and a call site that forgot would otherwise be the whole of it. `env` is what
this service *added* to the environment it inherited, never the environment itself.

### The switch

`stream` is the one part that is switched, per conversation, with `traceStream` on `meta.json`
(`PATCH /hybridflow-runner/conversations/{id}`, `{"traceStream": true}`). It is the whole exchange rather than
the reply, which is exactly what makes it a debugging artefact and not a transcript — and what a
driver understands becomes blocks while the rest is dropped, so this is the only place Claude's
`user` events and Codex's `item.started`, `item.updated`, `turn.started` and `turn.completed`
can be inspected together. The setting applies to subsequent turns.

Everything else is unconditional. The `run` and `exec` records are one line each, and stderr is
bounded below — so a turn that goes wrong on a conversation nobody had switched anything on for
still says why.

### Caps

| cap | value | what crossing it costs |
| --- | --- | --- |
| one trace | 1 MiB | the file stops, with a `note` saying so. The **head** is kept, unlike the record caps above: a trace is read for how the turn was set up and what it did first, and a turn that has written a megabyte of progress notices is one whose beginning nobody has seen. |
| one record | 8 K chars | cut, ending `…[cut]`. The line no longer parses as JSON, which is how it reads as the evidence it is. |
| traces per conversation | 20 | the oldest are deleted when a new turn opens one. The transcript keeps every turn there ever was; this keeps the ones somebody might still be debugging. |

A trace is never a reason for a turn to fail: one that cannot be opened is a single `warn` in the
service log and a turn that runs exactly as it would have.

### The MCP callback traffic is not here

A turn's tools calling this service back is **traffic**, not something the model said, so it is one
attribute on the line the access log already writes for every request: `turn=<conversation>/<turn>`,
beside the `source=TURN_TOKEN` that was already there. The turn token is minted for exactly one turn
and carries its name, which is what lets a turn's trace and the requests its tools made be read
together. No second store, and the ordinary line — a browser reading a folder — is unchanged.

## Older transcript records

Records with `tools[]` and no `blocks[]` predate block ordering. The transcript displays
the calls in their recorded order. Records with saved delegations retain their nested
blocks. Interruptions are recorded separately from the assistant reply.

## What is not captured, and should not be at all

The rest already lives somewhere with a lifetime of its own, and writing it down a second time would
only buy a copy that goes stale. Nothing below asks for a new store — each row is a case of the
folder being right to stop where it does.

| missing | where it goes today | where it belongs |
| --- | --- | --- |
| **Attachment bytes** | `<state>/claude-attachments/`, swept 30 days after upload and at startup only. | exactly there. The record names what was attached and keeps saying so after the bytes go, which is the truthful outcome: the message is history, the file was working material. |
| **What compaction dropped** | gone from the transcript at 8 MiB, with a notice saying how many records went. | nowhere new. The harness's own session still holds them, so the cut costs display history and never the model's memory. |
| **Native session history** | The harness's own session storage. For example, Claude Code stores session JSONL under `~/.claude/projects/`. | `meta.json` records the session ID that the harness uses to resume. |

## Transcript limits and deletion

The worker starts the harness with the full user prompt and briefing. Only their **saved
copies** have field limits. Even when the saved briefing is shortened, the separate
`instructions` field retains the complete standing instructions.

For older prompts without `instructionsComplete`, the conversation API recognizes an
incomplete copy by `truncated: true` and the worker's truncation marker immediately after
16,384 Unicode characters in `instructions`. The API preserves the recorded text and
confirms completeness for intact copies. The harness keeps its own session history.

Deleting removes this service's directory only. The CLI's own
`~/.claude/projects/<slug>/<sessionId>.jsonl` stays: `claude project purge` takes a directory rather
than a session, so purging one conversation there would take the folder's other sessions with it.
