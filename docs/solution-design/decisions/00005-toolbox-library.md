---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-08-31
tags: ["toolbox", "worker", "mcp", "installs", "dashboard"]
triggers: ["install JDK", "install node", "install python", "new MCP server", "tool byte cost", "ledger", "handshake probe", "202 install job", "internal/toolbox", "catalog.json", "toolbox.json", "MCPRegistry", "core.MCPServer", "KIAO_WORKER_TOOLBOX_PATH", "KIAO_WORKER_MCP_SERVERS", "POST /toolbox/install"]
supersedes: []
superseded_by: []
---

# 00005 — Machine outfitting is toolbox library with shipped catalogue.

## Context and Problem Statement

Installing JDK, Node LTS, Python and MCP servers is a machine concern shared by document
and harness features. It needs its own ownership, declared recipes and progress reporting;
installation does not belong to a conversation.

## Considered Options

* Provide a toolbox library with an embedded installation catalogue.
* Put installation behavior inside the harness library.
* Accept installation commands from client requests.
* Install distribution packages through elevated permissions.

## Decision Outcome

Chosen option: "Provide a toolbox library with an embedded installation catalogue", because
machine outfitting has its own lifecycle and clients can select deployment-owned recipes.

See [Toolbox contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/toolbox.md), [Worker composition](/operation/worker/docs/solution-design/toolbox.md) for the working rule.

### Consequences

* Bad, because explicit `--mcp-config` also uses `--strict-mcp-config`: a turn receives
  exactly the panel's registered servers and excludes the CLI's own registrations.
  The panel states this above the list.
* Bad, because Python servers can have large dependency trees, missing musl wheels or no
  available compiler. Each row reports the installer's result and log without promising
  universal availability.
