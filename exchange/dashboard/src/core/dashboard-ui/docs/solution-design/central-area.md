---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# The central area

Part of the [Dashboard solution design](../../../../../docs/solution-design/README.md).

[DashboardLayout](../../layout/DashboardLayout.tsx) keeps the panel areas and their stacks
mounted across file navigation. The pinned [Document tab](../../documents/DocumentPanel.tsx)
renders the active editor or folder listing in its shared scroller. A plugin main view uses
[LayoutContent](../../layout/LayoutContent.tsx) to place its controls in the Document tab strip
with access to the editor's providers. Embedded documents use their own controls and stack.

## Document-scoped dialogs

[useDocumentArea](../../documents/DocumentArea-ctx.tsx) exposes the document element
to descendants, including toolbar panels. Use it as antd's `getContainer` with absolutely
positioned mask and wrapper to cover only the document. Surrounding controls stay usable.
Outside the layout the hook returns `null`; fall back to the window.

## Panel stack

[CentralStack](../../documents/CentralStack-ctx.tsx) hosts forms and editors over a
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
Board host. See [board UI](../../../../plugins/hybridflow/docs/solution-design/board-ui.md).

Plugins declare `toolsMenuItems` to open panels from the top banner's “…” menu. Each entry
provides an id, label, optional icon and `panel` content. The shell selects the host at click
time from the active tab of the last central area used. Pointer interaction, keyboard focus
and programmatic tab selection update that area; closing the second central area falls back
to the first. The open document stays mounted and the selected tab stays selected.

[ToolsMenuProvider](../../top-banner/ToolsMenu-ctx.tsx) collects the enabled
manifest contributions and connects the banner to the primary layout's stack. A missing layout
disables the contributed entries. Entries are built with `stackPanelItem`.
