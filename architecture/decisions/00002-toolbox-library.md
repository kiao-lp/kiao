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

# 00002 — The worker's toolbox installs tools by catalogue ID.

## Context and Problem Statement

Document operations and agent turns can use the same runtimes. Installing a JDK, Node.js,
Python or an MCP server can take minutes and the worker may run without administrator
privileges. Which component should manage installations, who should specify the commands
and what privileges should they require?

## Considered Options

* **A1. Give the worker a toolbox with an embedded catalogue.** Dashboard sends a component
  ID. The toolbox runs the deployment's platform recipe, reports progress and records what it
  installed.
* **A2. Put installation in the harness library.** Have the code that launches turns also
  manage installers, track installed tools and expose installation jobs to Dashboard.
* **A3. Let clients supply installation commands.** Send the executable and arguments with
  each request. Have the worker run them under its service account and return the installer
  log.
* **A4. Install system packages with elevated privileges.** Map each component to a
  distribution package and grant the worker permission to invoke the system package manager
  for those installations.

## Decision Outcome

We chose **A1** because installed tools outlive conversations and serve several features.
The deployment controls which recipes run. On a host, the toolbox can install into a
writable directory under the service account.

See [C-005 — Toolbox installations](../constraints.md#c-005--toolbox-installations) and the
[worker catalogue](/operation/worker/docs/toolbox.md#catalogue-and-installation-prefix).

### Consequences

* Bad, because explicit `--mcp-config` also uses `--strict-mcp-config`: a turn receives
  exactly the panel's registered servers and excludes the CLI's own registrations.
  The panel states this above the list.
* Bad, because Python servers can have large dependency trees, missing musl wheels or no
  available compiler. Each row reports the installer's result and log without promising
  universal availability.
