---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Dashboard

Dashboard is kiao's React/Vite frontend. Its file views form **DCMS** with the
[`worker`](../../../operation/worker/docs/README.md) files service at `/api/files`.
The **Hybridflow** plugin provides boards, conversations and agent management for
**hybridflow**. Plugins select the editor or viewer for each document.

Start with [local setup and access](#running-locally), [test helpers](testing.md)
or the [plugin guides](plugins/README.md). See the [repository guide](/AGENTS.md)
for full builds and [documentation placement](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-documentation/SKILL.md)
for architecture, integration and decisions.

## Three source zones

| Zone | Owns | Public imports |
| --- | --- | --- |
| `src/core/` | Application framework, browsing, commands, layout and reusable UI foundation | `@kiao-dashboard-core` |
| `src/kit/` | Reusable editors, renderers and cross-plugin contracts | Explicit `@kiao-dashboard-kit/<module>` entry points |
| `src/plugins/` | Document editors, viewers, panels and app routes; one folder per plugin | The plugin's own modules |

Imports flow **`plugins → kit → core`**. Plugins can also use core directly through its
public facade. The [entry point](entry-point.md) can import core and kit. Neither imports
the entry point. Dashboard loads plugins through the catalogue. The entry point, core,
kit and other plugins never import a specific plugin.

Kit modules have separate entry points to avoid loading unrelated dependencies.
`tsconfig.paths.json` deliberately has no kit wildcard. See
[placement rules](plugins-rules.md) and [path aliases](path-aliases.md).

### Component solution designs

| Folder under `src/` | Local index |
| --- | --- |
| `core/auth/` | [Backend access and authentication](core/auth/README.md) |
| `core/config/` | [Runtime configuration](core/config/README.md) |
| `core/dashboard-ui/` | [Application shell, documents and toolbars](core/dashboard-ui/README.md) |
| `core/extensibility/` | [Plugin runtime contract and loading](core/extensibility/README.md) |
| `core/files/` | [File browsing, synchronization, actions and uploads](core/files/README.md) |
| `core/git/` | [Git panel and application diff mode](core/git/README.md) |
| `core/hotkeys/` | [Commands and hotkeys](core/hotkeys/README.md) |
| `core/import-gate/` | [Scanning, rendering and redaction](core/import-gate/README.md) |
| `core/markdown/` | [Markdown rendering, table columns and image links](core/markdown/README.md) |
| `core/navigation/` | [Internal links and navigation](core/navigation/README.md) |
| `core/text-fragment/` | [Passage links](core/text-fragment/README.md) |
| `core/toolbox/` | [Extensions and Components](core/toolbox/README.md) |
| `core/ui-foundation/` | [Reusable layout and interaction components](core/ui-foundation/README.md) |
| `core/view-state/` | [Persisted UI state](core/view-state/README.md) |
| `kit/archdia/` | [Diagram engine, file integration and language extensions](kit/archdia/README.md) |
| `kit/MarkdownEditor/` | [Visual editing, source, preview and table of contents](kit/MarkdownEditor/README.md) |
| `plugins/file-optimizations/` | [Duplicate consolidation and large-file reports](plugins/file-optimizations/README.md) |
| `plugins/hybridflow/` | [Boards and conversations](plugins/hybridflow/README.md) |
| `plugins/markdown-edit/` | [Static Markdown versions](plugins/markdown-edit/README.md) |

### core subsystems

Paths below are relative to `src/core/`.

| Area | Responsibility and design |
| --- | --- |
| `extensibility/` | Plugin contract, assembly and resolution |
| `dashboard-ui/` | [Application shell code map](core/dashboard-ui/README.md) for composition, layout, documents, toolbars and preferences |
| `dashboard-ui/documents/`, `dashboard-ui/layout/` | [Document panel and stack](core/dashboard-ui/central-area.md), embedded and secondary documents, panel layout and route views |
| `files/browser/`, `files/core/` | Folder listing, browsing state and mutations (`useFileOperations.ts`) |
| `files/nav-bar/`, `files/navigation/` | [File tree](core/files/file-navigators.md), [folder indexes](core/files/folder-index.md) and navigation |
| `files/dnd/` | [File drag and drop](core/files/file-drag-drop.md) |
| `files/disk-sync/` | [Saving](saving.md) and [following disk changes](core/files/disk-sync.md) |
| `files/actions/` | [Server file actions](core/files/server-actions.md) |
| `import-gate/` | [Upload scanning and redaction](core/import-gate/import-gate.md) |
| `files/selection/`, `files/clipboard/`, `files/context-menu/`, `files/creation/`, `files/view-mode/` | File selection, clipboard, menus, creation and display modes |
| `files/service/`, `auth/` | [Worker client and authentication](core/auth/backend-access.md) |
| `hotkeys/` | [Hotkeys](core/hotkeys/commands-hotkeys.md) and command dispatch |
| `dashboard-ui/toolbars/`, `dashboard-ui/application-controls/` | [Tab placement, visibility and application controls](core/dashboard-ui/tool-bars.md) |
| `git/` | [Git panel and application diff mode](core/git/git-panel.md) |
| `dashboard-ui/documents/secondary/` | Second document in a central area; see below |
| `ui-foundation/layout/` | [Resizable divisions](core/ui-foundation/split.md), resize handles and row-list styles |
| `ui-foundation/zoom/` | [Zoom controls](core/ui-foundation/README.md#zoom-controls) and [element magnification](core/ui-foundation/magnification.md) for messages, fenced Markdown blocks and other `zoomable` targets |
| `config/`, `toolbox/` | [Runtime configuration](core/config/runtime-config.md) and [Extensions and Components](core/toolbox/configuration-panel.md) |
| `view-state/` | [Persisted UI state](core/view-state/view-state.md), storage model and scoped hooks |
| `dashboard-ui/preferences/` | Theme, voice-language and split-pane adapters using persisted UI state |
| `markdown/`, `text-fragment/` | Shared renderer and [passage links](core/text-fragment/passage-links.md) |
| `ui-foundation/` | [Reusable widgets and interaction helpers](core/ui-foundation/README.md), grouped by purpose and independent of application services; import through `@kiao-dashboard-core` |
| `navigation/` | [Internal links](core/navigation/internal-links.md), application mount paths and internal navigation signals |
| `ui-foundation/interactions/` | Selection, pointed element state, pointer tracking and long press |
| `app-routes/` | Plugin URL-prefix declarations and matching before file paths |

## The plugin contract

| Need | Reference |
| --- | --- |
| Manifest, file resolution, capabilities and loading | [Runtime contract](core/extensibility/plugins-runtime.md) and [TypeScript interface](../src/core/extensibility/FileBasedPlugin.ts) |
| Build selection, import map and external projects | [Assembly](plugins-assembly.md) |
| Placement constraints and reasons | [Design rules](plugins-rules.md) |
| Authoring procedure | [Authoring guide](/exchange/dashboard/docs/plugins/authoring.md) |
| Delivered IDs and descriptions | [Catalogue](../src/plugins/catalogue.json) |
| Plugin usage and local code maps | [Plugin guides](plugins/README.md) |

The catalogue identifies delivered plugins; each `index.tsx` defines its file claims and contributions. Inventories stay in source, not in this index. `code-edit` and `text-edit` are fallbacks. The folder browser is a core contribution in every assembly. Git stays in core because it owns application diff mode.

### Secondary document (`src/core/dashboard-ui/documents/secondary/`)

Call `useSecondaryDocument().open(file)` from `@kiao-dashboard-core` to open a second file in the
second central area; create the file first if needed. `close()` clears it. The host owns
the layout; see [central areas](core/dashboard-ui/tool-bars.md).

## Details

### Documents and navigation

| Design | Covers |
| --- | --- |
| [Central area](core/dashboard-ui/central-area.md) | Document panel, stack and addressability |
| [File tree](core/files/file-navigators.md) | Refresh, reveal and remembered branches |
| [Folder index](core/files/folder-index.md) | Opening an Index file in place of a listing |
| [File drag and drop](core/files/file-drag-drop.md) | Payloads, targets and link insertion |
| [Upload review](core/files/upload-review.md) | Staging and Delete/Import decisions |
| [Import gate](core/import-gate/import-gate.md) | Secret scanning and redaction |
| [Internal links](core/navigation/internal-links.md) | DCMS links, mount paths and click interception |
| [Passage links](core/text-fragment/passage-links.md) | Matching, highlighting and copying selected text |
| [Image links](core/markdown/image-links.md) | Resolving document-relative images |
| [Static versions](plugins/markdown-edit/static-versions.md) | Generating `.md` from `.src.md` with embedded diagrams |

### State and application services

| Design | Covers |
| --- | --- |
| [Saving](saving.md) / [disk sync](core/files/disk-sync.md) | Autosave, external edits, conflicts and codecs |
| [View state](core/view-state/view-state.md) | Per-file and global UI state, config documents |
| [Provider stack](core/dashboard-ui/provider-stack.md) | Context order, startup and lifetimes |
| [Backend access](core/auth/backend-access.md) | Worker client, tokens and authentication |
| [Runtime configuration](core/config/runtime-config.md) | `dashboard.json` flags and plugin selection |
| [Extensions and Components](core/toolbox/configuration-panel.md) | Runtimes, MCP servers and plugins |
| [Background operations](background-operations.md) | Review of progress feedback and form locking |
| [Server actions](core/files/server-actions.md) | Manifest-driven file operations |
| [File optimizations](plugins/file-optimizations/file-optimizations.md) | Duplicate consolidation and large-file reports |
| [Entry point](entry-point.md) | Bootstrap, theme and web app manifest |

### Layout and plugin internals

| Design | Covers |
| --- | --- |
| [Tool bars](core/dashboard-ui/tool-bars.md) | Tabs, placement, visibility and sizing |
| [Split panes](core/ui-foundation/split.md) / [preview size](kit/MarkdownEditor/preview-size.md) | Weighted divisions and per-file preview zoom |
| [Git panel](core/git/git-panel.md) / [Conversations](plugins/hybridflow/conversations.md) | Git integration and conversation lifecycle |
| [Row lists](core/ui-foundation/row-lists.md) / [reordering](core/ui-foundation/reordering.md) | Striping, widths and keyboard-accessible drag ordering |
| [Commands and hotkeys](core/hotkeys/commands-hotkeys.md) | Registration, context and dispatch |
| [Path aliases](path-aliases.md) | TypeScript and Vite entry points |
| [Board UI](plugins/hybridflow/board-ui.md) | Board routes, gestures, IDs, merging and view state |
| [ArchDia internals](kit/archdia/archdia-edit.md) / [extension](kit/archdia/archdia-extending.md) | Models, SVG rendering and language extractors |

## Decision records

The [KIAO architecture decision catalogue](/docs/architecture/decisions/README.md) contains
Dashboard and cross-container decisions, allocates IDs and tracks supersession. Current
behavior belongs in the owning design or local guide.
The format and authoring reference is [code-adjacent-architecture](/agentic-resources/skill-code-adjacent-architecture/SKILL.md).

## Decision record viewer

The [Architecture panel](plugins/code-adjacent-architecture/README.md) reads
MADR decisions and Markdown registers of constraints and principles. It shares a filter
across the three tables. The plugin guide covers source lists, metadata and links to entries.

## Running locally

From the repository root, start Dashboard and worker without authentication
(`VITE_NO_SECURITY=true`):

```bash
./bin/local-start-kiao.sh
```

Use Node.js 24 LTS with npm to build and test Dashboard.
To run Vite separately, build the reference libraries first
(`./bin/build-reference.sh` from the repository root) and provide a running worker.
From `exchange/dashboard/`:

```bash
npm install
npm start          # Vite, served under /dashboard
npm run build      # typecheck, plugin builds and shell → build/
npx vitest run src/core/extensibility/plugin-resolution.test.tsx  # use the affected test path
```

To build the standalone image, build the reference libraries and run
`docker build -f exchange/dashboard/Dockerfile .` from the repository root.
The image serves Dashboard at `/dashboard/`.

Run a relevant Playwright spec against the throwaway stack through the e2e runner:

```bash
cd ../../e2e
bin/run-tests.sh tests/dashboard/plugin-smoke.spec.ts
```

## Access requirements

A secured deployment requires an account in the identity provider named by
`VITE_OIDC_AUTHORITY`, an OIDC login through the public `dashboard` client, and the
`files_user` role. Access tokens authorize worker requests; see
[backend access](core/auth/backend-access.md).
