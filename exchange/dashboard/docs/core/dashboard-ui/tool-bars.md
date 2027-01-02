---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Tool bars (`src/core/dashboard-ui/toolbars/`)

Part of the [Dashboard solution design](../../README.md).

Dashboard has left and right columns around **one or two central areas**. Registered tabs
can move between areas through **Tools → Show**. Placement, selection, visibility
and sizing are global for each screen size.

Each tab declares its ID, title, icon, placement and rendering options. Load panel data
when the tab is first revealed. Open panels stay mounted across file navigation and can
subscribe to the file or folder when their content depends on it.

Git, Boards, Bookmarks and Usage default to the left area. **Architecture** defaults
to the first central area and uses the saved placement key `decisions`.
Saved placements take precedence over these defaults.

[Usage](../../../src/core/dashboard-ui/usage/UsageTab.tsx) reads disk usage from the worker when
first opened and on refresh. With conversations enabled, Hybridflow contributes harness quotas,
sign-in and access to harness settings through `usage.harnesses`. The disk card follows those
sections and uses the same [usage styles](../../../src/core/dashboard-ui/usage/UsageTab.css).
The tab uses the saved placement keyed by `chat-usage`.

## Placement and controls

The [document tab](../../../src/core/dashboard-ui/documents/DocumentPanel.tsx) is pinned at the start
of the first central strip. Other tabs can share that area, allowing a narrow screen to use
one column with a tab chooser.

[ShowMenu](../../../src/core/dashboard-ui/application-controls/ShowMenu.tsx) lists movable tabs.
Its [layout grid](../../../src/core/dashboard-ui/toolbars/LayoutGrid-cmp.tsx) shows the
current placement:

- Click another rectangle to move or restore the tab and reveal that area.
- Click its current rectangle to remove the tab; removed tabs appear dimmed in the menu.
- Use the second central area's visibility switch to add or remove it. Its panels move to the
  first area when it is removed. Invalid saved placements fall back to the tab's default.

A strip appears when an area has multiple tabs or carries controls. Tabs are on the left
and the active tab’s controls are on the right. A tab can declare
`additionalPanels` or render `CentralPanelControls` when its controls need panel state.
The optional `caption` on `CentralPanelControls` centers the read-only panel title in the space
between tab icons and actions. It appears only when the whole title fits. Text editing belongs
in the panel. A choice menu in the strip uses one icon at normal button width and sizes its
open menu to its choices. A stacked panel takes over the strip until it closes. Document controls come from
`LayoutContent.additionalPanels`.

The strip keeps the action area’s width independent of the tab overflow button. Panel actions
scroll when they run out of space. Where the visibility switches appear, contextual documentation
follows them at the right end of the strip. In other areas, help scrolls with the panel actions.
The mindmap’s [document controls](../../../src/plugins/mindmap-edit/index.tsx) wrap in narrow
panels. Formatting selectors show the current value in a compact preview and size their open
lists independently. Tooltips name the setting and its current value.

Empty side columns are omitted. The second central area can open empty. A tab mounts on first visit.
The Document tab mounts immediately,
even when another tab is active, so its editor and stack followers do not depend on a visit.

## Visibility and sizing

**Tools** is the first control in the leftmost visible area's tab strip. The **visibility switches**
are at the right end of the rightmost visible area's strip, immediately before its help button
when present. From left to right, they control the left column, the second central area
and the right column. The first central area stays visible.
An empty side column has a disabled switch. Hiding a side column preserves its placements
and proportion. Visible areas share the freed space. Central split proportions survive closing
and reopening the second area. Showing a tab or opening a secondary document reveals its area.

The first central strip offers the **magnifier** when an element is selected and the
**companion-file selector** when the open file has companions. The strips take their place
in the normal layout of their areas.

[ApplicationControls](../../../src/core/dashboard-ui/application-controls/ApplicationControls.tsx)
connects the shell menu to the layout and to the file search dialog. **Tools → Search** and
**Ctrl+Shift+F** (**Cmd+Shift+F** on Mac) open the dialog, including from an editor.
A successful query closes the dialog and opens the Document tab's search results panel.
A refused query stays editable with the server message beside it. **Tools → Configuration** opens
the dictation language selector, which writes through the persisted `voiceLanguage` preference.

Dragging a separator transfers width between its two neighboring columns. Resizing the
window scales the visible columns in proportion, with room reserved for the application
menu and visibility switches in narrow areas. On first use, saved pixel widths are
converted to weights using the available viewport width, reserving space for the center.

## Persistence and navigation

| State | Scope |
| --- | --- |
| Tab placement and explicit tab choice | Global |
| Area visibility, central-area count and column weights | Global |
| Split proportions | Global, per split row |

Tabs without a saved placement use their defaults. `activeTabIn` derives the active tab from
the saved choice and available tabs, with the pinned document tab leading each central area.
All global state uses the view-state document selected for the screen size.

Opening a file or folder URL selects Document once per navigation, on first load and on links
to the current document alike. A panel route selects its declared tab. Other areas retain their
selection and visibility. Placement stays global across documents. Pushing a document-hosted
stack panel brings Document forward. Panels hosted by another central tab remain there.
See [view state](../view-state/view-state.md) and [central stacks](central-area.md).

Use `showTab(tabId, barId)` when an operation names a specific area. It places and selects
the tab together, revealing the second central area when requested. Pinned tabs keep their
assigned area.

[`barsModel.ts`](../../../src/core/dashboard-ui/toolbars/barsModel.ts) owns the pure placement rules
for menus, layout and tests. Placements identify bars. Widths belong to sides.
