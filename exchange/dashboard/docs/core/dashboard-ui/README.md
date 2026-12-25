---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Dashboard UI solution design

Part of the [Dashboard solution design](../../README.md).

| Design | Covers |
| --- | --- |
| [Central area](central-area.md) | Document panels, scoped dialogs and host stacks |
| [Provider stack](provider-stack.md) | Startup gates, composition order and provider lifetimes |
| [Tool bars](tool-bars.md) | Tab placement, selection, visibility and sizing |
| [User manual](user-manual.md) | Bundled Markdown and contextual documentation in the tab strip |

## Code map

The Dashboard application shell lives in `src/core/dashboard-ui/`. It composes feature contributions, renders
the application frame and document areas, and connects reusable widgets to saved preferences.

| Folder | Owns |
| --- | --- |
| `app/` | Application providers, core and plugin contributions, theme configuration and viewport styles |
| `layout/` | Panel-area layout and the view that opens plugin app routes |
| `documents/` | Active document view, document tab, dialog containment, central panel stack and embedded documents |
| `documents/secondary/` | Second document state, tab and view |
| `application-controls/` | Tools menu, layout switches and companion-file selector |
| `toolbars/` | Tab registration, placement, visibility, sizing and rendering |
| `preferences/` | Persisted theme, voice-language and split-pane adapters |

Reusable components stay in [ui-foundation](../ui-foundation/README.md). Their Dashboard
adapters live here; the storage model and scoped persistence hooks stay in `view-state/`.
Plugin contracts, assembly and resolution stay in `extensibility/`; route declarations and
matching stay in `app-routes/`.

File browsing, Git, Markdown, upload review and **Extensions and Components** keep their feature modules.
The shell registers their contributions without owning their implementation. Authentication
and startup remain in `src/App.tsx`; worker-client creation stays in `files/service/`.

Plugins use the existing [public facade](../../../src/core/public-api.ts), which exports the shell's layout,
document, toolbar and preference APIs alongside the reusable widgets.
