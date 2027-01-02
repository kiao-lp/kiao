---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "superseded by ADR-00022"
superseded_by: ["00022"]
date: 2026-11-17
tags: ["apm", "git", "agentic-resources", "hybridflow", "provenance"]
triggers: ["agentic resource", "agent package", "agent.json", "apm.yml", "task_execution", "agentic-resources.json"]
---

# 00011 — Each agentic resource has its own Git repository and APM project.

## Context and Problem Statement

Hybridflow kept agent drafts and numbered publications in PostgreSQL. Local and remote
runners needed to reproduce an agent's instructions, skills and MCP tools after later
edits. How should KIAO distribute a complete publication and identify what a task
actually ran?

## Considered Options

* **A1. Publish resources in separate Git repositories.** Give each agent, skill and MCP tool
  an APM project. Tag releases, lock dependencies and record the agent commit and resolved
  settings in `hybridflow-store` for each task execution.
* **A2. Keep agent publications in PostgreSQL.** Maintain the catalogue in `hybridflow-store`.
  On publication, append an immutable `agent_version` row. When creating a conversation, copy
  the configuration identified by agent ID and version.

## Decision Outcome

We chose **A1** because a Git commit identifies the sources and APM can restore the
locked dependencies on another runner. A database version fixed the agent configuration
but did not package its dependencies.

The owner wanted to distribute each agent from its own GitHub repository. The original
design kept each resource's history separate from the application's. Each assembly
tracked commits and optional remotes in a catalogue.
For local dependencies, `kiao.lock.json` recorded the commits and `.apm/resources/`
contained their files. Agents adopted shared changes by updating their dependencies
and publishing again. APM used Git references and its lockfile for remote dependencies.

[ADR 00022](00022-shared-resource-publications.md) replaces the repository layout and
release rules for [catalogued resources](../constraints.md#c-013--agentic-resources).
[Execution provenance](../constraints.md#c-014--execution-provenance) still applies.
Before launch the runner records the commit, harness, model, effort, runner, conversation,
turn, time and resolved settings in `task_execution`. Pi settings exclude secrets.

## More Information

[Migration V028](/operation/hybridflow-store/docs/schema.md#v028--agent-publications-and-archives)
describes the former SQL publications.
[Migration V036](/operation/hybridflow-store/docs/schema.md#v036--gitapm-resources-and-execution-provenance)
introduced `task_execution` and retired SQL agent definitions and publications.

Initially, `hybridflow-store` exposed the catalogue. Today the
[agentic resource manager](/docs/solution-design/agentic-resources.md#runtime-responsibilities)
prepares the packages. The worker installs the selected package and resolves the local
Pi profile when applicable. The [agent definition](/agentic-resources/skill-hybridflow/references/execution/agents.md#source-and-publication)
keeps identity in `agent.json` and standing instructions in `.apm/agents/*.agent.md`.
[Skill delivery](00012-agent-packages-deliver-skills.md) follows the selected publication.
See [APM's usage skill](https://github.com/microsoft/apm/tree/main/packages/apm-guide/.apm/skills/apm-usage).
