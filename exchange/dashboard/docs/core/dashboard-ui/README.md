---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Dashboard UI solution design

Part of the [Dashboard solution design](../../README.md).

- [Central area](central-area.md) : manage document panels, scoped dialogs and host stacks.
- [Tool bars](tool-bars.md) : set tab placement, selection, visibility and sizing.
- [User manual](user-manual.md) : bundle Markdown and provide contextual help in the tab strip.

## Startup and provider lifetimes

[DashboardApp](../../../src/core/dashboard-ui/app/DashboardApp.tsx) loads
[view state](../view-state/view-state.md) alongside configuration. Wait for the
[plugin manifests](../extensibility/plugins-runtime.md#startup) and saved preferences
before mounting the interface. Apply the saved theme for the current screen size
before paint, using Pro light as the fallback for both HTML and Ant Design.
[Theme tokens](/reference/kiao-style/README.md)

Provider order determines which contexts a component can read. Providers must render
their children while loading. Keep state that survives navigation in an app provider.
Use `withGlobalProvider` for the active document and its controls.

Register [diagram renderers](../../../src/markdownDiagrams.ts) before mounting React.
Preview, copying and static export need the kit even when the corresponding editor
plugins are absent.

## Keyboard commands

Register [hotkeys](../../../src/core/hotkeys/HotkeyRegistry.ts) with `usePluginHotkeys`
for the plugin's lifetime. Check the current selection, pointed element and document
at dispatch time. Leave keyboard navigation to the focused menu, including Enter and
Space on its buttons. See [SVG shortcuts](../../plugins/svg-edit/README.md#gestures).

## Component boundaries

Reusable components stay in [ui-foundation](../ui-foundation/README.md). Their Dashboard
adapters live here; the storage model and scoped persistence hooks stay in `view-state/`.
Plugin contracts, assembly and resolution stay in `extensibility/`; route declarations and
matching stay in `app-routes/`.

File browsing, Git, Markdown, upload review and **Extensions and Components** keep their feature modules.
The shell registers their contributions without owning their implementation.
See [backend access](../auth/backend-access.md) for authentication and the worker client.

Plugins use the existing [public facade](../../../src/core/public-api.ts), which exports the shell's layout,
document, toolbar and preference APIs alongside the reusable widgets.
