---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Managed agents

Read to select, install, configure, publish or delete an agent. Task settings are in
[cards](../cards.md); [runners](runners.md) covers machine selection. The `agent_*` MCP tools
perform these operations; HTTP equivalents are in [api-curl](../api-curl.md).

An agent provides standing instructions and assembles resources for related tasks. A harness
executes each turn and offers its model and permission options. An agent specifies which
harnesses can run it. A task's `settings.agent` is the agent's stable **id**.
The manager lists agents from the delivered snapshot and from editable projects.

## Select an agent

Read `agent_list(compact=true)` before choosing an id. Match the task to the **published description** when
present. Descriptions guide selection; `instructions` are standing orders sent beside task prompts.
Published agents can start task conversations. Choose the agent, one of its supported harnesses
and the model or Pi profile while defining the task. Set reasoning effort on the task. The runner
checks the selected options against its catalogue.

A missing agent retains its task reference. Change the task's agent or reinstall its repository
to restore the same identity. Other settings of an existing task remain editable while it is missing.

## Fields

| Field | Rule |
|---|---|
| `repository` | Git URL for `agent_create`; cloning retains the repository's identity and publications. |
| `id` | Generated for a new local agent; retained across cloning and reinstallation. |
| `name` | Required for a new local agent; unique without regard to case. |
| `harnesses` | Nonempty list drawn from `claude`, `codex`, `muse`, `pi` and `vibe`. A new agent supports all five by default. |
| `description` | Selection guidance; an empty string clears it. |
| `instructions` | Standing orders for turns. |
| `published` | Latest Git publication, with commit, APM lock digest and optional tag. |
| `revision` | Used for conditional patches and publication. |

## Source and publication

For an agent delivered with a project, edit the sources in the project's checkout.
The **path** locates the package in the selected Git commit. Regenerate the locks
and deliver the new revision. The publication and clone commands below apply to
separate editable projects. [Project workflow](/agentic-resources/skill-kiao-agentic-resources/references/kiao.md)

`agent_create` with a Git `repository` URL clones the project and resolves dependencies with APM.
Set `importOnly: true` to require an existing agent. Initialization uses the supplied name and
supported harnesses. With no repository URL, supply a name to initialize a local Git repository.
Native `.apm/agents/*.agent.md` definitions hold the description and standing instructions.
`agent.json` holds identity, display name and supported harnesses. `apm.yml` declares dependencies.
Dashboard's Agentic resources editor edits these working-tree files.

Skills and MCP modules with a Git remote use Git references in `apm.yml`. **Local** in the agent
editor temporarily uses the working tree. Clear those checkboxes before publishing. **Use local
draft** in **New conversation** captures the draft and its current resources for a test conversation.

Call `agent_publish` to release the draft. Publication installs dependencies,
compiles, commits, tags and pushes the release when a remote exists. If the tool returns
`pushConfirmation`, explain which local dependency sources would be included in the remote Git publication. After the owner
confirms, repeat the call with the returned token as `confirmation`. `agent_versions` reads the
history, oldest first. Existing conversations retain their selected publication; changing a task's
agent forks its conversation onto that agent.

## Delete a local clone

Call `agent_delete` with only the id to inspect `deletion` risks and its `confirmation` fingerprint.
Present the warnings about missing remotes, local changes, unpushed refs or unavailable remotes.
After the owner confirms, call `agent_delete` with that fingerprint. A repository change requires
reviewing its current state again. Tasks retain their agent reference after deletion.

Workers install committed packages through APM's frozen install and retain a verified local cache.
Every task execution records the agent commit, resolved harness, model, effort, runner,
conversation and turn. Dashboard's Executions view exposes that immutable configuration.
