---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# The configuration panel (`src/core/toolbox/`)

Part of the [Dashboard solution design](../../README.md).

The **Configuration…** tools-menu entry opens a panel over the focussed central tab. One searchable list combines runtimes, MCP servers and Dashboard plugins. Kind icons
match the filter chips; search matches title, description and ID.

## Ownership and behavior

| Kind | Owner | Controls |
| --- | --- | --- |
| Runtime or MCP server | Worker machine; catalogue compiled into worker | Installation jobs and, for MCP, registration |
| Dashboard plugin | Build catalogue and store `dashboard.json` | Store selection, applied to the browser after reload |

Requests send only catalogue IDs, never arbitrary shell commands, package names or versions.
The worker owns install commands and validation; see its [toolbox contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/references/toolbox.md)
and [toolbox design](/operation/worker/docs/solution-design/toolbox.md).

Installation jobs survive panel closure. The UI polls their state and logs. Dependency prompts
use the catalogue already loaded (`missingRequires`); software not installed by this service
has no uninstall control.

Plugin changes save the requested list and explain the required reload: manifests establish
the provider stack once before initial rendering. The panel names requested plugins absent
from the build. See [assembly selection](../../plugins-assembly.md) and
[runtime enablement](../extensibility/plugins-runtime.md#the-two-enablement-levels).

MCP rows show tool count and definition bytes per model request. Installation and registration are separate controls. Registered servers here are the exact set each turn receives.

## Harness panels

Enabled, installed Claude Code, Codex and Muse have panels in Tools and on their Configuration rows.
Each panel lists the available model IDs, saves the active choices and designates a default.
The agent picker shows one column per active model. **Pi (harness)** is available while Pi is enabled.
It manages execution profiles and can declare an external installation. Each profile has a column of its own.
Switching off a harness removes its menu entry, closes its open panels and withdraws its credentials,
sign-in, usage and execution choices. The Configuration row remains available to switch it on again.
[Harness options and persistence](/agentic-resources/agent-developer/.apm/skills/kiao-hybridflow-development/references/harnesses.md#model-preferences)

## Code map

| File | Responsibility |
| --- | --- |
| `useToolbox.ts` | Catalogue, installation jobs and polling |
| `ToolboxPanel.tsx` | Unified rows, dependency prompts and controls |
| `usePlugins.ts` | Built catalogue, store choices, missing IDs and reload state |
| `itemKinds.tsx`, `ToolboxFilter.tsx` | Shared kind icons, filters and search |
| `menuItems.tsx` | Tools menu items for Configuration and harness panels |
| `HarnessModelsPanel.tsx` | Active and default model controls |
