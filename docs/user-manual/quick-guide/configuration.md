---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Configure Dashboard and its tools

[User manual](../README.md)

## Install tools and enable plugins

Open **Tools → Configuration**. Search by name or filter for runtimes, MCP servers or Dashboard
plugins. Open a row to see its details and installation state. You can leave Configuration while an
installation runs and reopen it to see its result. On an MCP server row, registration controls
whether the server is available to turns.

Toggle a Dashboard plugin and reload Dashboard when prompted. The installed Dashboard build
determines which plugins are available. Optional panels and menu entries appear when their plugin
is enabled.

## Choose harness models

Open the harness’s entry in **Tools** or in its **Configuration** row. Select the models to offer
in the agent picker and choose a default. For **Pi (harness)**, configure profiles with their own
provider, model and credentials. [Set up Pi](pi-harness.md)

## Manage credentials

Open **Tools → Credential Store** to set up accounts for integrations or grant a dedicated
project secret to a System Script. Expand an entry to inspect its status and available actions.
Set up profile grants for services a containerized task needs. [Execution profiles and service grants](../deep-dive/container-profiles.md)
