---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Extensions and Components (`src/core/toolbox/`)

Part of the [Dashboard solution design](../../README.md).

The **Extensions and Components…** entry in **Tools** opens a panel over the active central tab.
One searchable list combines runtimes, MCP servers and Dashboard plugins. Kind icons match the
filter chips. Search matches titles, descriptions and IDs.

## Ownership and behavior

| Kind | Owner | Controls |
| --- | --- | --- |
| Runtime or MCP server | Worker machine; catalogue compiled into worker | Installation and update jobs, harness enablement and MCP registration |
| Dashboard plugin | Build catalogue and store `dashboard.json` | Store selection, applied to the browser after reload |

Requests send only catalogue IDs, never arbitrary shell commands, package names or versions.
The worker owns install commands and validation; see its [toolbox contract](/docs/solution-design/partitions/environment-equipment/toolbox.md)
and [toolbox design](/operation/worker/docs/toolbox.md).

Installation jobs survive panel closure. The UI polls their state and logs. Dependency prompts
use the catalogue already loaded (`missingRequires`); software not installed by this service
has no uninstall control.

Runtime rows show provenance and package revision when available. Image runtimes link to the
container replacement guide. System and external runtimes show the applicable update route.
When a separate PlantUML service renders the diagrams, its deployment supplies Graphviz.

The **Docker Engine** row shows client provenance independently of launch readiness. An
unavailable engine or a failed probe displays the relevant setup action. **Execution profiles**
reads the same probe when the panel opens and can recheck it independently of listing or saving
profiles. [Worker probe](../../../../../operation/worker/docs/toolbox.md#docker-engine)

Plugin changes save the requested list and explain the required reload: manifests establish
the provider stack once before initial rendering. The panel names requested plugins absent
from the build. See [assembly selection](../../plugins-assembly.md) and
[runtime enablement](../extensibility/plugins-runtime.md#the-two-enablement-levels).

MCP rows show tool count and definition bytes per model request. Installation and registration are separate controls. Registered servers here are the exact set each turn receives.

## Harness panels

Claude Code and Codex rows show an **Update** button and target version when the worker finds a newer
release. The release check starts after the inventory loads, including on **Re-read**. The
button starts a single harness job and shows progress on the row. Job completion refreshes the
inventory and checks for updates again. A failed check on one row leaves the other rows usable.

Use the **gear icon** in **Usage** or on the harness row in **Extensions and Components** to open the
settings for an installed, enabled harness. The worker reports which panels are available. **Re-read**
refreshes that list after a change outside Dashboard. Each model panel lists the available model IDs,
saves the active choices and designates a default. The agent picker shows one column per active model.
**Pi (harness)** can also open from its row while Pi is enabled and being set up, so the user can
declare an external installation. It manages execution profiles, each with its own picker column.
Switching off a harness closes its open panels and withdraws its credentials, sign-in, usage and
execution choices. Use its row in **Extensions and Components** to switch it on again.
[Harness options and persistence](/docs/solution-design/partitions/conversations/harnesses.md#model-preferences)

**Retry stalled turns** appears above the model list or Pi profile tabs. Each panel reads and
saves its own [worker setting](/operation/worker/docs/quiet-turns.md) independently
of model discovery and profile edits. The control shows the last confirmed value while saving.
If a request fails, **Reload setting** reads the worker's current value.

## Code map

| File | Responsibility |
| --- | --- |
| `useToolbox.ts` | Catalogue, installation jobs and polling |
| `ToolboxPanel.tsx` | Unified rows, dependency prompts and controls |
| `usePlugins.ts` | Built catalogue, store choices, missing IDs and reload state |
| `itemKinds.tsx`, `ToolboxFilter.tsx` | Shared kind icons, filters and search |
| `menuItems.tsx` | Toolbox panel declarations and worker-reported availability for harness settings |
| `HarnessConfigurationButton.tsx` | Shared gear icon for opening the registered harness panel |
| `HarnessModelsPanel.tsx` | Active and default model controls |
| `HarnessRetrySetting.tsx` | Shared retry control for the model and Pi panels |
