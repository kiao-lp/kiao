---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# The file tree

Part of the [Dashboard solution design](../../README.md).

The [File tree tab](../../../src/core/files/nav-bar/fileNavigationTab.tsx) defaults to the
left column, initially hidden. Use the left-column switch to reveal it or **Tools → Show** to move or hide it.
Placement follows [tool bar rules](../dashboard-ui/tool-bars.md), including fallback for removed bars and
ignoring unregistered tabs.

## Reading and reveal

[FileTree](../../../src/core/files/nav-bar/FileTree-cmp.tsx) browses the whole store.
Expanders open folders without navigating; row clicks open the file or folder. Branches load
one folder at a time and reread whenever opened. Open branches persist across sessions.
The current folder reuses the browser's listing, keeping creations and deletions synchronized.

Navigation expands the path and centers its row once per document, only if the row is not
already fully visible. Later manual expansion and row clicks retain the scroll position.
The header's crosshair explicitly reveals the current document again; the request remains
pending until any required branch reads finish and the row is drawn. Refresh and locate stay
outside the scroller.

The crosshair beside a document reference reveals its target without opening it. The
[app-level request](../../../src/core/files/nav-bar/RevealInTree-ctx.tsx) waits for the tree to mount and is consumed
once. The tree expands the ancestors, brings Files forward and briefly marks the target row.
[ConfiguredMarkdown](../../../src/core/markdown/ConfiguredMarkdown.tsx) adds the button to store links.
Embedded renders can disable it with `revealLinkTargets={false}`. HTML and PDF exports omit it.

## Refresh after mutations

Every row offers the browser context menu, including creation, rename, delete and paste.
A mutation may affect a folder other than the one currently browsed.
[useRefreshFileList](../../../src/core/files/core/CurrentFileList-ctx.tsx) therefore both
reloads the current listing and increments a **store revision**.

The tree responds by rereading branches that are open and already loaded, except the current
folder supplied by the browser. It does the same on mount. Unchanged listings do not reach React,
preserving row offsets. `withListing` removes cached descendants absent from a replacement
listing, preventing deleted branches from reappearing under a reused folder name.

**Rebuild search index** refreshes the listing when the worker returns its
[conversion result](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/search-indexes.md).
[Each request](../../../src/core/files/core/useReindexFiles.ts) has its own notification key.
The result or error replaces that request's progress message, even when two selections
are being indexed at once.

## Lifetime

[NavTreeStore](../../../src/core/files/nav-bar/NavTreeStore-ctx.tsx) owns cached listings and
scroll position for the app's lifetime. The tree pane stays mounted during file navigation.
When reopened or moved to another area, it restores the cached listings and offset.

## Embedding the tree

`FileTree` from `@kiao-dashboard-core` takes a file source with `listFiles`, a root label,
the selected path, an `onOpen` callback and optional row menu items. Mount one instance per
source. Increment its `revision` after a repository change to refresh open folders. Its row
layout and directory-loading logic are shared with the DCMS tree. Its cache, expanded folders,
selection target and menus belong to the host panel.

The package editor supplies the manager's [package file API](/operation/agentic-resource-manager/docs/README.md)
and opens a selected source after pending writes succeed. Markdown previews and Word exports
load relative images through the package client. Paths starting with a slash resolve from the
DCMS root.
