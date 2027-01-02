---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# The central area

Part of the [Dashboard solution design](../../README.md).

[DashboardLayout](../../../src/core/dashboard-ui/layout/DashboardLayout.tsx) keeps the panel areas and their stacks
mounted across file navigation. The pinned [Document tab](../../../src/core/dashboard-ui/documents/DocumentPanel.tsx)
renders the active editor or folder listing in its shared scroller. A plugin main view uses
[LayoutContent](../../../src/core/dashboard-ui/layout/LayoutContent.tsx) to place its controls in the Document tab strip
with access to the editor's providers. Embedded documents use their own controls and stack.

Dashboard places [messages](../../../src/core/ui-foundation/feedback/message.tsx) below the
tab strip so toolbar actions stay accessible while a message awaits dismissal.

## Secondary document

Use `useSecondaryDocument` from `@kiao-dashboard-core` to show a second file.
Create the file first if needed, then call `open(file)`. The host reveals the
[second central area](tool-bars.md). Call `close()` to clear the selection.

## Document-scoped dialogs

[useDocumentArea](../../../src/core/dashboard-ui/documents/DocumentArea-ctx.tsx) exposes the document element
to descendants, including toolbar panels. Use it as antd's `getContainer` with absolutely
positioned mask and wrapper to cover only the document. Surrounding controls stay usable.
Outside the layout the hook returns `null`; fall back to the window.

## Panel stack

[CentralStack](../../../src/core/dashboard-ui/documents/CentralStack-ctx.tsx) hosts forms and editors over a
central tab. Each panel fills its host and has a floating close control; covered panels remain
mounted, preserving state. There is no mask or focus trap, so users can keep using the file
tree and drag files into a form. Confirmations remain modals.

Stack panels use the 800–899 z-index range, with the shared stack at 800 regardless of
depth. Magnification uses 900–999; Ant Design masks, modals and popups use 1000+.
Dialogs opened from a panel therefore cover the stack and block interaction with it.

- Push with `useCentralStack().push({ id, ... })`. A stable ID replaces an existing panel
  on top rather than creating duplicates.
- Close with `close(id)` from any descendant or use the frame's cross. `onClose` runs whenever
  the panel leaves, allowing its opener to retain state.
- Read changing content from context rather than capturing it in the pushed element.
- The top panel owns the right of its host's tab strip. Set `additionalPanels` when pushing
  static controls, or render `CentralPanelControls` inside the panel for controls using its
  local state and providers. Closing it restores the previous panel's controls, or the tab's
  controls when the stack is empty. A panel with no controls leaves that space empty.

A panel's `host` names its tab; Document is the default and comes forward when a panel arrives.
Other hosts display their panels only in that tab. Git diff and search results use
document-hosted panels. Hybridflow's template forms use its own
Board host. See [board UI](../../plugins/hybridflow/board-ui.md).

Plugins declare `toolsMenuItems` to open panels from the **Tools** menu. Each entry
provides an id, label, optional icon and `panel` content. The shell selects the host at click
time from the active tab of the last central area used. Pointer interaction and keyboard focus
within a panel or its tabs update that area, as does programmatic tab selection. Closing the
second central area falls back to the first. The open document stays mounted.

[ToolsMenuProvider](../../../src/core/dashboard-ui/application-controls/ToolsMenu-ctx.tsx) collects the enabled
manifest contributions and connects Tools to the primary layout's stack. A missing layout
disables the contributed entries. Entries are built with `stackPanelItem`. Set `showInMenu: false`
to register a panel reached through its own control, such as harness settings.

The current Dashboard URL carries `tool=<id>` for the most recently opened visible registered
panel, using its declared ID. Opening a copied address restores the named panel over the
addressed document or board. Closing or covering it updates the same history entry to match
the visible stack.

Use `ToolPanelLink` with the declared ID to open a Tools panel from another view. The link
opens in the active central tab and can be copied or opened in another browser tab.
