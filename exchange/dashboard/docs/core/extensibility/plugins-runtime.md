---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Dashboard plugins — runtime contract and mechanisms

Use the [plugin interface](/exchange/dashboard/src/core/extensibility/FileBasedPlugin.ts)
for manifest fields, [assembly](../../plugins-assembly.md#build-model) for builds and delivery,
and [design rules](../../plugins-rules.md) to decide where a feature belongs.
The [plugin skill](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dashboard-plugin/SKILL.md)
covers the authoring procedure.

## What a plugin is

Each delivered plugin exports one `DashboardPlugin` manifest from `index.tsx`.
Use the same ID for its folder under `src/plugins/`, its
[catalogue entry](/exchange/dashboard/src/plugins/catalogue.json) and its manifest.
The build and the loader both derive the module path from that ID.

The manifest requires only `id`. The host loads plugins through the catalogue.
A plugin can contribute [panels](../dashboard-ui/central-area.md#panel-stack),
routes or capabilities without handling files. See [the two enablement levels](#the-two-enablement-levels)
before gating a contribution.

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

The `code-edit` fallback takes its source and configuration formats from the [readable text registry](../../../src/core/files/service/textFiles.ts).
That registry also supplies upload review and clipboard eligibility. Syntax highlighting follows the
language available for the filename in CodeMirror.

## Derived registries

When [combining manifests](/exchange/dashboard/src/core/extensibility/PluginList-ctx.ts),
preserve the full compound suffix on rename and duplication. Keep Markdown renderer
keys globally unique because a later registration overwrites an earlier one.
Assembly order determines provider nesting and capability precedence. Creation
commands have their own menu order, independent of nesting.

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
| [`layout.overlay`](../../../src/core/dashboard-ui/toolbars/AreaOverlays.tsx) | `demo` | All overlay components receive the global or central area ID. | The shell renders the usual columns. |
| [`board.highlights`](../../plugins/demo/README.md) | `demo` | The first provider returns the card IDs, directed paths and thickness for a board. | Hybridflow draws the unmodified board. |
| [`terminals.profileAction`](../../../src/core/toolbox/profileTerminalContract.ts) | `hybridflow` | First terminal action for a saved execution profile. | Profiles remain editable without **Test in terminal**. |
| [`usage.harnesses`](../../../src/core/dashboard-ui/usage/usageTabContract.ts) | `hybridflow` | Harness usage sections and documentation. | The Usage tab still shows disk usage. |

Hybridflow uses `tags.ui` for board tag controls.

## Startup

Load the configuration before selecting plugins. In parallel, load saved view state
so the [first render](../dashboard-ui/README.md#startup-and-provider-lifetimes) uses
the person's preferences. Build the provider stack once the manifests are ready.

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

Read `dashboard.json` through the config document API. Seed the
[defaults](/exchange/dashboard/src/core/config/DashboardConfig-ctx.tsx) only on a
404. On other read or parse errors use defaults for this session.

Only an explicit `false` disables `gitEnabled` or `chatEnabled`. Preserve legacy
`agentEnabled` and `claudeCodeEnabled` flags and saved plugin choices across renames.
An absent plugin list uses the build's defaults. An empty list loads none.
See [config document storage](../view-state/view-state.md#config-documents).

[Load plugins](/exchange/dashboard/src/core/extensibility/assembly/pluginAssembly.ts)
in the requested order. A store can request a plugin absent from a smaller build.
Report missing or failed modules in **Extensions and Components**, skip them and let
other plugins claim their files.

**Manifests precede interfaces.** Keep matchers, providers and capabilities available immediately;
defer heavy interfaces with `lazyComponent` from `@kiao-dashboard-core`. Each interface owns its loading and
error boundary, so a Git panel or unrelated editor cannot hold the document back. Providers render
children while loading: nesting controls context access, not initialization completion order.
Shared agent-option reads are pooled per client, including capability consumers above chat providers.

## Changing the loaded set

[Save the selection](/exchange/dashboard/src/core/toolbox/usePlugins.ts) in catalogue
order regardless of click order, then apply it to the page that made it: the assembly
imports the modules the store now names and drops the ones it no longer does. Keep the
current set on screen while the next one loads, so switching a plugin never blanks the page.

Applying a selection changes the provider stack, so what it wraps mounts again. View state
and the configuration sit above the assembly and survive that; local state below it does
not. A plugin absent from the build stays reported instead of retried.

## The two enablement levels

1. **`plugins` decides what is imported.** An omitted plugin's bundle is never fetched, and its
   files fall through to another claimant.
2. **`isEnabled(config)` gates contributions from a loaded plugin.** Apply this gate to
   routes, toolbar tabs and Tools menu entries before their individual conditions.
   Hybridflow uses `chatEnabled` to gate Conversations, Usage and Chain runs.

File claims, creation commands, providers and capabilities remain active when `isEnabled` is false.
Hybridflow also applies `chatEnabled` to Play and conversation links on boards.

## Runtime constraints

- Link `<id>/style.css` before importing the module, idempotently. The build supplies an empty
  stylesheet for a plugin without CSS to avoid 404s.
- Keep `withGlobalProvider` active only while the plugin's document is open, guarding a null
  `currentFile`.
- App providers and toolbar panels survive file navigation. The Document tab switches main
  views and their providers when the file type changes. A main view can pass document controls
  to `LayoutContent.additionalPanels` and Tools menu items to `TopBanner.additionalToolsItems`.
