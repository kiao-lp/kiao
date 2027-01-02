---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

<a id="workflow-agents-and-harnesses"></a>
# Agents and harnesses

← [worker wire protocol](/docs/solution-design/protocol.md).

<a id="workflow-agents"></a>
## Agents

An **agent** is a reusable resource for a coherent set of tasks. Its stable identity
lets an AI task reference it across publications. Its definition can supply standing
instructions, declare skills and MCP servers as dependencies, and specify supported
harnesses and preferences for the model, reasoning effort and execution profile.

A **harness** runs turns and manages its native sessions, models and permission modes.
Examples include Claude Code, Codex, Pi and Mistral Vibe. Some harnesses also offer sign-in
and quota tracking. The Hybridflow runner coordinates turns and passes the selected
agent’s instructions and resources to the harness.
Profiles and credentials belong to the installation running the turn.

See [agentic resource flows](agentic-resources.md) for the publication or draft captured
by a conversation and the package used for each turn.

For operations under `/hybridflow-runner/agents`, check the
[worker routes](/operation/worker/internal/hybridflow-runner/http/routes.go) and
[manager contract](/operation/agentic-resource-manager/docs/README.md#http-contract).

An agent response includes its latest publication as `published`. A task conversation captures
that configuration at creation as `agentVersion`. A replay of a completed flow node selects the current
publication for its new conversation. Definitions and publications retain their harness and model
strings when runtime catalogues change.

## Harness endpoints

Every path in this section also accepts `/harnesses/…` and `/claude/…` as compatibility prefixes,
using the same handler and payload.

Use the [shared types](/reference/kiao-worker/src/harness-types.ts) for options,
usage and sign-in responses. `GET /hybridflow-runner/usage` returns `404` when a harness
has no account quota and `503` when a supported read fails. A failed status read also
returns `503`. For runner identity, distinguish a deployment override, a saved choice
and an unassigned runner.

**Usage is per harness, and the payload is a list of windows.** It reports the quota for the
account the harness uses. For example, `?harness=codex` reports the ChatGPT plan used by Codex.
Omit `harness` to get the default harness's quota.
The payload is `{ windows: [{ windowMinutes, percentUsed, resetAtEpochSeconds }] }`,
tightest window first. Each window names its own duration, and the client derives its label
from the minutes. An empty list is a real answer — an account whose
plan reports no window — and reads as an unavailable quota rather than as a failure.

Where the figures come from differs per harness. Claude has no way
to see the rate-limit headers but to spend a **one-token probe** on the Anthropic API; Codex is a
read — `codex app-server` speaks JSON-RPC on stdio and `account/rateLimits/read` answers the snapshot
its own status line is drawn from. `codex exec` says nothing about an account: its stream carries
what one turn cost and no more. A probe the Claude quota refuses is read all the same: once a window
is spent the API answers it `429` with the same headers, so a full window reaches the client as a
full quota bar. Mistral Vibe reads account quota through its app server. Playback uses
the harness's ordinary usage read, and an explicit refresh can request a fresh reading.

Read choices from `GET /hybridflow-runner/options` through the
[worker proxy](/docs/solution-design/protocol.md#path-prefixes). Avoid hard-coded
catalogues because installed CLIs and credentials can change between requests.

Codex also offers the service tiers its catalogue advertises beside each plain model: for example,
`gpt-6.1-sol@priority` labelled “GPT-6.1 Sol · Fast”. The driver sends the slug with `-m` and the
tier as `service_tier`, on fresh and resumed turns alike. An explicit `@default` choice selects
Standard; a plain slug preserves the host's configured speed. Older catalogues with only
`additional_speed_tiers` remain supported. Reasoning levels, including `max`, `ultra`, and any
future value, come from the catalogue and are passed through as `model_reasoning_effort`.

Codex's `turn.completed.usage` is filed in the conversation and, for a played flow node, in the
board's usage records. Input totals already include cached input and output totals
already include reasoning. Count each once.
No dollar cost is inferred. Older reports without these breakdowns still carry their totals.

`harnesses` lists each available harness and its models, effort levels and permission modes.
The first entry is the default harness, also named in `defaultHarness`. Its lists are repeated
at the top level for older clients.

`defaultModel` and `defaultEffort` describe the harness choices used when execution settings omit
them. Codex also publishes each model's supported reasoning levels. Legacy Codex
requests that omit both fields use the CLI defaults until a model preference is saved.

`harnesses[].permissionModes` lists the choices for the task or conversation's harness.
Claude Code advertises `auto` when its CLI help lists the mode. Codex advertises `auto` when
`codex exec --help` lists `--approve-for-me`. Both turn settings and AI task playback use these choices.
The worker implements [Manual Live](turn-control.md#manual-live).

`KIAO_WORKER_HYBRIDFLOW_RUNNER_BYPASS_ENABLED=false` withdraws `bypassPermissions` from the options
and rejects it at every entry point. See [Withdrawing bypass](turn-control.md#withdrawing-bypass).

## Model preferences

Use `GET /hybridflow-runner/harness-models` to discover configuration panels.
The agent picker uses `harnesses[].activeModels` with the default first.
Selecting a column records that exact model on the task or conversation.
Pi uses a column per execution profile.

The worker saves a JSON document per harness under `harness-models/` in the worker state
directory. A write requires the default to be one of the active model IDs. If a catalogue drops an
ID, the worker offers the active models still available and uses the
[initial selection](/operation/worker/internal/hybridflow-runner/harnesses/model_preferences.go)
if none remain. A catalogue read leaves the saved preferences intact.

## Harnesses

A publication declares which harnesses can run the agent. A conversation captures
its choice at creation. Recheck the [registry](/operation/worker/internal/hybridflow-runner/harnesses/harnesses.go)
on each request so installing a CLI or changing a panel switch takes effect without
a restart. Pi also requires a valid installation and profile.

The [deployment flags](/operation/worker/docs/configuration.md#deployment-settings) and the
Configuration switch gate model preferences, profile setup,
credential management, usage reads and sign-in. Requests to disabled features return `404`.
The options response includes `harnesses` for runnable choices and `enabledHarnesses` for agent
definitions, which can name enabled harnesses before installation or setup. Both arrays can be
empty. Dashboard refreshes these lists after configuration changes.

Use each harness's advertised modes, sign-in options and
[capabilities](/reference/kiao-worker/src/harness-profile-types.ts).
Keep optional features behind the corresponding
[driver interfaces](/operation/worker/internal/hybridflow-runner/harnesses/driver.go).

**Codex Auto** uses Codex's automatic reviewer with `on-request` approvals and a `workspace-write`
sandbox. These settings apply when starting or resuming a turn. Auto remains available when the
deployment disables Bypass. On Linux, shell commands in this mode require an environment that
allows Codex's Bubblewrap sandbox to create user namespaces, including when using a Docker profile.

**A between is refused on Codex.** `codex exec` reads its prompt from stdin to end-of-file before the
turn starts, so there is no second channel into a running one. The message goes back to the box it
was typed in — `no_running_turn`-style refusal on the socket — rather than being queued for a turn
that will never read it.

## Signing the host's CLI in

`/hybridflow-runner/auth/login/*` signs in the `claude` CLI **of the service host** from a browser. The flow is
two round trips because the CLI's is: `start` spawns `claude auth login --claudeai`, which prints an
authorize URL and then blocks reading the code from stdin; the user opens that URL, authorises, and
copies the code the callback page displays; `code` writes it to the stdin still held open from the
first call. One `claude` process is parked between the two.

- **At most one sign-in is in flight.** Starting another replaces it — an abandoned attempt's code
  is unusable anyway. An unfinished one is killed after 10 minutes, and on service shutdown.
- **`code` with nothing in flight is `409`**; a code that is empty, over 512 chars, or contains a
  newline is `400`, refused before it reaches a line-oriented stdin.
- **A refused code is not an HTTP error.** Like `/git/*`, the step answers `200` with
  `{"ok": false, "message": "<what the CLI said>"}`. The same holds for a `start` that yields no URL.
- **The three POSTs are enabled by default; `KIAO_WORKER_HYBRIDFLOW_RUNNER_CLAUDE_LOGIN_ENABLED=false`
  makes them `404`.** Completing the flow binds the host's CLI to whichever account authorises it.
  `/hybridflow-runner/auth/status` stays reachable either way, and reports
  the flag as `loginEnabled` so one request tells a client both that a sign-in is needed and whether
  it may offer one. Disabling Claude itself makes all four routes return `404`.

`claude auth status --json` **exits 1 when logged out** while still printing a well-formed status,
so the exit code is not the signal — a parsable payload is. Reading it otherwise would turn the
endpoint's most useful answer into a `503`. The code is never logged.

For Claude, `loggedIn` reflects whether a new turn could authenticate. An expired refresh token
or cleared OAuth tokens turn a positive CLI status into `false`. An expired access token can
still renew, and unreadable credentials leave the CLI status as reported.

`GET /hybridflow-runner/auth/status?harness=codex` runs `codex login status` using the worker's
environment and credential store. Exit 0 means credentials are present; exit 1 with the explicit
`Not logged in` message means signed out. Other failures return `503`, without exposing the CLI's
output (which may include part of an API key). Dashboard checks this before creating a Codex
conversation and before sending a new turn; a signed-out result opens Usage without creating the
conversation or sending the message. Failed status reads block the action until a retry.
An explicit `CODEX_API_KEY` also satisfies the preflight, matching `codex exec`; configured
workload identity retains the CLI's precedence over that key.

The device flow uses `POST /hybridflow-runner/auth/{harness}/login/start`,
`GET /hybridflow-runner/auth/{harness}/login/status` and
`POST /hybridflow-runner/auth/{harness}/login/cancel`. Codex uses
`login --device-auth`. Mistral Vibe opens the browser sign-in page supplied by its app server.
The start response provides the URL and any device code. Poll status until
`{"pending": false, "ok": …}`. That read consumes the result. Status without a sign-in returns
`409`. Starting a sign-in replaces any pending sign-in for that harness. Cancellation, expiry and
worker shutdown release the sign-in process.

Set `KIAO_WORKER_HYBRIDFLOW_RUNNER_CODEX_LOGIN_ENABLED=false` or
`KIAO_WORKER_HYBRIDFLOW_RUNNER_VIBE_LOGIN_ENABLED=false` to disable the corresponding routes.

`POST /hybridflow-runner/auth/codex/key` passes the supplied API key on stdin to
`codex login --with-api-key`. A rejected key returns `{"ok": false}` with the CLI's message.
The key is never logged. The Codex login flag also governs this route.

Each options entry advertises its harness's offer as `login` — the shapes, whether the deployment
exposes them, and the host command where it does not — so the usage panel learns from the request
it already makes both that a sign-in exists and whether it may offer one.

Pi resolves exact installations and connections through independent execution profiles, rather than PATH defaults. Its model-specific options, sessions, permissions and deferred messages are described in [Pi execution profiles](pi.md).
