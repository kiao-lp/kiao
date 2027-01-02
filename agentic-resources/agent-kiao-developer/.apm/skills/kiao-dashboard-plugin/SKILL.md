---
name: kiao-dashboard-plugin
description: This skill should be used when the user asks to "create a Dashboard plugin", "add a plugin", "support a new file type", "modify a plugin", "add a toolbar tab", "add a creation command", "add a context menu entry", "offer a capability", "consume a capability", "open a secondary document", "add an app route", "write a plugin project", or works with Dashboard plugins, the plugin catalogue, plugin manifests, or files under exchange/dashboard/src/plugins/.
---

# Dashboard Plugin Authoring

1. Choose a delivered plugin or an external project with the [authoring guide](/exchange/dashboard/docs/plugins/authoring.md). Check [assembly](/exchange/dashboard/docs/plugins-assembly.md) for registration and build inputs.
2. Check [placement and import rules](/exchange/dashboard/docs/plugins-rules.md) before sharing code. Use the [runtime contract](/exchange/dashboard/docs/core/extensibility/plugins-runtime.md) for manifests, claims and capabilities.
3. For editors, apply [saving rules](/exchange/dashboard/docs/saving.md). Test the affected paths with [Dashboard test helpers](/exchange/dashboard/docs/testing.md) and verify the built plugin.
4. Keep local guides under `exchange/dashboard/docs/plugins/` and link them from the [plugin index](/exchange/dashboard/docs/plugins/README.md).
