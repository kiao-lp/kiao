---
name: kiao-environment-equipment-development
description: Implement or review KIAO toolbox operations, runtime installation, component discovery, Docker checks and MCP server registration across Dashboard and worker.
---

# Environment and equipment development

Read the [toolbox contract](references/toolbox.md) before changing installation jobs,
component states, Docker checks or the MCP servers offered to a turn. Clients send
component IDs. The worker resolves each ID against the deployed catalogue.

- For recipes, ownership and runtime selection, see the [worker toolbox](/operation/worker/docs/toolbox.md).
- For controls and progress in Dashboard, see the [configuration panel](/exchange/dashboard/docs/core/toolbox/configuration-panel.md).
- For the proposed catalogue structure, see the [resource catalogue proposal](/docs/solution-design/proposals/kiao-delivered-resources.md).
