---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# UI foundation solution design

Part of the [Dashboard solution design](../../README.md).

| Design | Covers |
| --- | --- |
| [Split panes](split.md) | Weighted divisions, resizing and controlled state |
| [Card and tabular lists](row-lists.md) | Full-width cards, row actions, table striping and column widths |
| [Reordering](reordering.md) | Pointer and keyboard ordering through row grips |

## Zoom controls

[`ZoomControl`](../../../src/core/ui-foundation/zoom/ZoomControl.tsx) takes a **label**, a **factor**,
a change handler and optional presets. The host owns the factor and its persistence. Two controls
can share a tab strip. Their labels distinguish the targets in tooltips and accessible names.
The manual and Markdown previews share reading presets from 50% to 200%.
The [element magnifier](magnification.md) uses the subset from 100% to 200%.

The menu marks the current value, including an intermediate level set by dragging or scrolling.
Pointer capture keeps the drag on its button beyond the tab strip. After four pixels of movement,
each horizontal pixel adds or subtracts one percentage point from the starting zoom, bounded by
the presets. The yellow guide uses viewport coordinates in a portal outside the strip.
Releasing the pointer keeps the value and suppresses the associated click.

## Zoomable editing surfaces

`ZoomSurface` scales the content and its layout together so scroll bounds follow the zoom.
Its outer element forwards the editor's ref and interaction handlers. The host owns the scroll container.
By default, passing a change handler on the surface enables Ctrl/Cmd-wheel in ten-point steps.

- ArchDia and Graph use the SVG's intrinsic dimensions. Their file views have their own editor.
  This also covers ArchDia's Markdown editing dialog and the zoomable Graph embedded in Markdown,
  where the canvas is fitted to the column at 100%.
- Mindmaps size the surface from the notes and keep the document pane's scrolling and the map's
  keyboard shortcuts.
- The SVG editor uses the drawing's dimensions and places its text editor and context menu in
  the outer surface's coordinates.
- Hybridflow boards supply the logical size of the cards, workflows and links. The board's
  scroll container uses the surface's `navigation` option with the tab strip's zoom levels.
  Ctrl-wheel steps through those levels around the pointer. Ctrl-drag pans the board within
  its scroll bounds.

## Decision records

- [Magnification in place](magnification.md).
- [KIAO interface design](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-ui-design/SKILL.md).

The [shared decision index](/docs/architecture/decisions/README.md) tracks IDs and supersession.

## Code map

Reusable UI components and interaction helpers live here, including those used only by a
plugin. They depend on their siblings and UI libraries, without Dashboard services, file
models, plugin capabilities or store access. Component styles live beside their components.

| Folder | Provides |
| --- | --- |
| `clipboard/` | Copy text, HTML and SVG/PNG controls and SVG clipboard support |
| `code-editor/` | [Text, code and JSON editors](code-editor/README.md), [text comparison](code-editor/comparison.md) and editor scrolling |
| `feedback/` | Viewport-aware tooltips, retryable error boundaries and progress feedback |
| `forms/` | Form fields, key/value editing, [name dialogs](../../../src/core/ui-foundation/forms/NameDialog.tsx) and confirmation dialogs |
| `interactions/` | Context menus, selection, pointing, pointer tracking, long press and hover |
| `language/` | Language flags, language selection and default language names |
| `layout/` | Weighted split panes, resize handles, vertical labels, [card and tabular lists](row-lists.md) |
| `media/` | Asynchronous images, image previews and SVG rendering |
| `navigation/` | Page navigation with a draft page number |
| `react/` | Context helpers and lazy components with local loading/error handling |
| `reorder/` | Pointer and keyboard list reordering |
| `scrolling/` | Following growing content until the reader scrolls away |
| `styles/` | CSS injection |
| `text-input/` | Unicode keyboard and highlighting by character range |
| `theme/` | Theme context and document theme attribute |
| `toolbar/` | Toolbar buttons and SVG icons |
| `voice-input/` | Speech-enabled inputs and buttons, plus spoken punctuation formatting |
| `zoom/` | Zoom controls, Ctrl-wheel zoom and element magnification |

Dashboard plugins and kit modules import these widgets through `@kiao-dashboard-core`. Existing
`@kiao-dashboard-kit/components`, `@kiao-dashboard-kit/code-editor`, `@kiao-dashboard-kit/reorder` and
`@kiao-dashboard-kit/zoom-control` entry points remain aliases to the same implementations.
`react-concise` and `react-advanced-interactions` also keep their shared context identity.

For reuse in another application, import the relevant module or [index.ts](../../../src/core/ui-foundation/index.ts).
The theme uses the `kiao-style` theme vocabulary and CSS tokens. Controls also use React,
Ant Design and, where relevant, CodeMirror or browser speech recognition. Language selection
accepts its own language codes and names; clipboard controls accept their own labels and CSS
classes. `data-zoom-controls` marks a control bar that magnification must leave visible.

## Tooltips

[Tooltip](../../../src/core/ui-foundation/feedback/Tooltip.tsx) waits for the pointer to settle and keeps its popup in the
viewport. Set `interactive` when the content needs scrolling or pointer interaction. Once
the tooltip opens, the popup stays available as the pointer moves from the trigger into it.

## Context menus

[ContextMenu](../../../src/core/ui-foundation/interactions/ContextMenu.tsx) provides the themed action list, viewport placement
and dismissal for files, toolbar tabs, board lists, cards, workflow rectangles, drawing surfaces
and Markdown passages. Wrap a trigger element for a right-click menu. Set `trigger="click"`
for a menu button, as on a task card with several conversations. Pass client coordinates when
a single menu serves several targets or the gesture needs to be checked first. The caller
supplies the actions and handles selection, conditional opening and any touch or keyboard
shortcuts specific to its usage.

## State ownership

The foundation's `ThemeProvider`, `VoiceInputProvider` and `SplitRow` keep local state by
default. A caller can control them with `theme`/`onThemeChange`,
`language`/`onLanguageChange` and `weights`/`onWeightsChange`, respectively.

Dashboard persists these values through adapters in `core/dashboard-ui/preferences/`:
`ThemePreferences`, `VoiceInputPreferences` and `PersistentSplitRow`. The `@kiao-dashboard-core`
facade's `VoiceInputProvider` and `SplitRow` use these adapters, keeping the stored keys
`voiceLanguage`, `theme` and `split:<id>`. The foundation itself has no persistence dependency.

The application shell lives in [dashboard-ui](../dashboard-ui/README.md): layout, document
panels, toolbars and application controls. File and navigation views, Git, **Extensions and Components**,
Markdown rendering, boards and conversations stay with their feature modules. Format engines
and their editors remain in the kit or their plugin; their generic controls belong here.
