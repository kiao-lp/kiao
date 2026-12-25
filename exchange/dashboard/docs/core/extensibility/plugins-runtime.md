---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Dashboard plugins — runtime contract and mechanisms

This page explains what a plugin is and how Dashboard uses it: the manifest, file resolution,
derived registries, loading, enablement and the relationship with skills. Selection, builds and
delivery are in [plugins-assembly.md](../../plugins-assembly.md); placement rules and their
precedents are in [plugins-rules.md](../../plugins-rules.md). The
[`dashboard-plugin` skill](/agentic-resources/skill-dashboard-plugin/SKILL.md) provides the authoring procedure.

## What a plugin is

A plugin is **an ES module** whose `index.tsx` exports one `plugin: DashboardPlugin` manifest, plus
one entry in [catalogue.json](/exchange/dashboard/src/plugins/catalogue.json):
`{ id, title, description }`. Its ID is its folder name under `src/plugins/`, and the entry point
is always `src/plugins/<id>/index.tsx`. Both the build and the loader derive that path.

The manifest is the entire interface between a plugin and the framework. core never imports
a plugin, and plugins never import one another.

File handling is optional. Plugins may contribute panels, application routes, providers,
creation commands, Markdown renderers or capabilities without claiming any file type.

## Manifest fields

The contract is [FileBasedPlugin.ts](/exchange/dashboard/src/core/extensibility/FileBasedPlugin.ts).
Only `id` is required. Plugins such as `tags`, `bookmarks` and `hybridflow` contribute panels.

| Field | Contribution |
| --- | --- |
| `fileConfigFor(file)` | Claims a file with `{ fileLabelCmp, mainView }`, or returns `null`. Omit it when the plugin handles no files. |
| `fileExtensions` | Declares claimed suffixes for resolution and generic rename/duplicate behavior. |
| `fallback` | Used only by `code-edit` and `text-edit` to claim files no specific plugin handles. |
| `CreationProvider` | Adds a “New <type>” creation command. |
| `toolBars` | Adds tabs to a layout area with `id`, `title`, `icon`, `render`, `defaultBar`, `flush` and a per-tab `isEnabled`. |
| `toolsMenuItems` | Adds Tools menu entries opening panels over the active central tab: `id`, `label`, `icon`, `panel` and an optional per-item `isEnabled`. The shell renders each tab's host stack. Build entries with `stackPanelItem({ id, title, icon, content })`. |
| `markdownRenderers` | Renders `[[type:id\|title]]` links; merged across the app. |
| `capabilities` | Offers optional features to the host or to other plugins. |
| `appRoutes` | Claims URL prefixes for pages outside the file store. With `panel`, opens that tab and selects its content beside the document; otherwise replaces the document with a page. |
| `providers` | Keeps state alive across document navigation for the app's lifetime. |
| `fileConfigFor(file).withGlobalProvider` | Optional wrapper for the document view and its controls. |
| `isEnabled(config)` | Gates routes, toolbar tabs and Tools menu entries only; see [the two enablement levels](#the-two-enablement-levels). |

## File resolution

`fileConfigFor` decides whether a plugin claims a file. Its declarations decide which claim wins;
registration order does not break ties between different suffix lengths.
Plugins without `fileConfigFor` are excluded from file resolution; their other contributions
remain available. `resolveFilePlugin` returns a `FileBasedPlugin` with a required handler, so
document views and labels can safely call it.

<!-- kiao:diagram
```mermaid
flowchart TD
    D{Directory?} --&gt;|yes| B[Folder browser]
    D --&gt;|no| S{Specific claimant?}
    S --&gt;|yes| L1[Longest declared suffix wins]
    S --&gt;|no| F[Fallback: code-edit, then text-edit]
```
-->
![File plugin resolution](plugins-runtime.assets/01-mermaid.svg)

1. **Directories always open in the folder browser**, whatever their names. Its `isDirectory`
   claim beats any suffix. The browser is core's own plugin, imported in
   [DashboardApp.tsx](/exchange/dashboard/src/core/dashboard-ui/app/DashboardApp.tsx) and placed first, outside the catalogue, because
   every assembly must browse the store.
2. **A specific claim beats a fallback claim**: `.mmap.json` wins over `code-edit`'s `.json`
   because of its kind, before comparing suffix lengths.
3. **Between claims of the same kind, the longest declared suffix wins**: `.arch.md` beats
   `.md`. Suffix scoring is case-insensitive; `fileConfigFor` still decides whether to claim a file.

A claim without a declared suffix has no matching suffix length.
[resolveFilePlugin](/exchange/dashboard/src/core/extensibility/PluginList-ctx.ts) selects the winner.
List order still determines toolbar proposal order and precedence for capabilities that choose
the first provider.

## Derived registries

Resolution, creation commands, tabs and pooled values all derive from the loaded plugin list.
[PluginList-ctx.ts](/exchange/dashboard/src/core/extensibility/PluginList-ctx.ts) builds these registries:

| Registry | Derivation | Constraint |
| --- | --- | --- |
| `customLinkRenderers` | Merges each plugin's `markdownRenderers`. | Collisions silently overwrite; keys must be globally unique. |
| `knownExtensions` | Pools all declared `fileExtensions`, longest first. | An `.arch.md` file must retain the full suffix even when another plugin declares `.md`. |
| `capabilities` | Keeps all providers of each name in assembly order. | An unpublished name is absent; consumers define how to work without it. |

`App.tsx` composes the other contributions similarly. Every `CreationProvider` registers its
command, with the menu ordered by `order` rather than nesting. App providers mount in list order;
`AppRoutesFromPlugins` publishes URL prefixes.

## Communication between plugins

A store chooses its plugin set, so an unloaded plugin has no module another plugin can import.
Ask whether the consumer would still work without the provider:

- **Shared code** moves into `@kiao-dashboard-kit/<module>` and is imported by both plugins.
- **An optional feature** travels as a capability published under a manifest name. The consumer
  handles its absence: no Play without `chat`, and no tag colors without `tags`.

The [capabilities kit](/exchange/dashboard/src/kit/capabilities/index.ts) defines contracts
between plugins. Core defines the contracts its own panels consume and exports them through
[`@kiao-dashboard-core`](../../../src/core/public-api.ts). Each consumer chooses the first
provider or combines several. A capability may be a hook because the registry and function
identities remain fixed for the app's lifetime.

| Name | Provider | Value | Absence behavior |
| --- | --- | --- | --- |
| `tags.ui` | `tags` | `TagChips`, `TagPicker`. | No tag colors or filter row. |
| [`terminals.profileAction`](../../../src/core/toolbox/profileTerminalContract.ts) | `hybridflow` | First terminal action for a saved execution profile. | Profiles remain editable without **Test in terminal**. |
| [`usage.harnesses`](../../../src/core/dashboard-ui/usage/usageTabContract.ts) | `hybridflow` | Harness usage sections and documentation. | The Usage tab still shows disk usage. |

Hybridflow uses `tags.ui` for board tag controls.

## Startup

Three providers in [DashboardApp.tsx](/exchange/dashboard/src/core/dashboard-ui/app/DashboardApp.tsx) establish the sequence:
`WorkerClientProvider`, `DashboardConfigProvider`, then `PluginAssemblyProvider`. Configuration
chooses the plugins, the assembly loads them, and only then can the manifest-derived provider
stack be constructed.

View state loads in parallel under `WorkerClientProvider`. `ViewStateReady` waits for it before
mounting interfaces, so their hooks see saved values on the first render.

<!-- kiao:diagram
```mermaid
sequenceDiagram
    participant C as DashboardConfigProvider
    participant A as PluginAssemblyProvider
    participant P as PluginListProvider + App
    C->>C: Read dashboard.json, normalize, seed if missing
    C--&gt;>A: Requested plugins[]
    A->>A: loadPluginAssembly imports each module
    A--&gt;>P: manifests + missing
    P->>P: Build the provider stack once
```
-->
![Plugin startup sequence](plugins-runtime.assets/02-mermaid.svg)

[DashboardConfigProvider](/exchange/dashboard/src/core/config/DashboardConfig-ctx.tsx) reads
`dashboard.json` outside the managed document tree through the configuration-documents API, exposing
`{ chatEnabled, gitEnabled, plugins }`:

- An existing document supplies normalized configuration.
- A missing document (404) is seeded with the [default plugin selection](../config/runtime-config.md).
- Other errors, such as an unreachable backend or malformed JSON, use defaults so the app opens.

`normalizeConfig` accepts `agentEnabled` and `claudeCodeEnabled` as `chatEnabled`. `PLUGIN_RENAMES` preserves saved choices across plugin renames. An absent plugin list uses the default selection; an empty list loads none.

[PluginAssemblyProvider](/exchange/dashboard/src/core/extensibility/assembly/PluginAssembly-ctx.tsx)
uses [loadPluginAssembly](/exchange/dashboard/src/core/extensibility/assembly/pluginAssembly.ts) to
import named plugins in the requested order before the initial view mounts. A name absent from
this build is expected when a smaller assembly opens the store. A module that fails to load is
logged with `console.error` and skipped. Both cases appear in `missing` in **Extensions and Components**.

**Loading waits once.** The list determines the provider stack, creation commands and tabs. It is
read at mount and remains fixed. File resolution falls back to another claimant when a plugin
is unavailable.

**Manifests precede interfaces.** Keep matchers, providers and capabilities available immediately;
defer heavy interfaces with `lazyComponent` from `@kiao-dashboard-core`. Each interface owns its loading and
error boundary, so a Git panel or unrelated editor cannot hold the document back. Providers render
children while loading: nesting controls context access, not initialization completion order.
Shared agent-option reads are pooled per client, including capability consumers above chat providers.

## Changing the loaded set

[usePlugins.ts](/exchange/dashboard/src/core/toolbox/usePlugins.ts) powers the configuration
panel's plugin controls:

- Save `plugins` with `saveConfigJson` in catalogue order, independent of click order.
- Show that reloading is required. `dirty` compares against the configuration at page load.
- Name requested plugins absent from this build through `missing`.

## The two enablement levels

1. **`plugins` decides what is imported.** An omitted plugin's bundle is never fetched, and its
   files fall through to another claimant.
2. **`isEnabled(config)` gates contributions from a loaded plugin.** It filters `appRoutes`
   through `AppRoutesFromPlugins`, `toolBars` through `PluginContributions` and `toolsMenuItems`
   through `ToolsMenuFromPlugins`, with each contribution's own `isEnabled` refining that result.
   Hybridflow uses `chatEnabled` to gate Conversations, Usage and Chain runs.

File claims, creation commands, providers and capabilities remain active when `isEnabled` is false.
Hybridflow also applies `chatEnabled` to Play and conversation links on boards.

## Runtime constraints

- Read the plugin set once before the first view mounts; change it by reloading the page.
- Report and skip failed modules; resolve unhandled files through the next claimant.
- Link `<id>/style.css` before importing the module, idempotently. The build supplies an empty
  stylesheet for a plugin without CSS to avoid 404s.
- Keep the capability registry fixed for the app's lifetime; its providers may be hooks.
- Keep `withGlobalProvider` active only while the plugin's document is open, guarding a null
  `currentFile`.
- App providers and toolbar panels survive file navigation. The Document tab switches main
  views and their providers when the file type changes. A main view can pass document controls
  to `LayoutContent.additionalPanels` and Tools menu items to `TopBanner.additionalToolsItems`.

## Sources

- Contract and resolution: [FileBasedPlugin.ts](/exchange/dashboard/src/core/extensibility/FileBasedPlugin.ts),
  [PluginList-ctx.ts](/exchange/dashboard/src/core/extensibility/PluginList-ctx.ts),
  [capabilities](/exchange/dashboard/src/kit/capabilities/index.ts).
- Startup and loading: [DashboardApp.tsx](/exchange/dashboard/src/core/dashboard-ui/app/DashboardApp.tsx),
  [DashboardConfig-ctx.tsx](/exchange/dashboard/src/core/config/DashboardConfig-ctx.tsx),
  [PluginAssembly-ctx.tsx](/exchange/dashboard/src/core/extensibility/assembly/PluginAssembly-ctx.tsx),
  [pluginAssembly.ts](/exchange/dashboard/src/core/extensibility/assembly/pluginAssembly.ts),
  [usePlugins.ts](/exchange/dashboard/src/core/toolbox/usePlugins.ts).
- [Decision index](/docs/architecture/decisions/README.md), especially the assembly decisions of 2026-08-31.
