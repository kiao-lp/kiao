---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Bookmarks

The Bookmarks panel keeps a flat, ordered list in `kiao-user-config/bookmarks.json`:

```json
[
  {
    "title": "Document guide",
    "link": "/docs/guide.md",
    "note": "Use this as a starting point."
  }
]
```

Each entry has a title, a DCMS link or web URL, and a Markdown note. This JSON file versions
with the documents. Refresh flushes pending writes before rereading.

[Bookmarks user guide](/docs/user-manual/dcms/files.md#bookmarks)

## What it claims

The manifest omits `fileConfigFor`; `code-edit` opens the JSON file. The plugin contributes
a toolbar tab and an app-lifetime provider. The provider loads on first use and preserves
the list and pending edits when navigation replaces a document's layout.

## Files

| File | Role |
| --- | --- |
| `index.tsx` | Manifest, tab and provider |
| `bookmarksFile.ts` | Parsing, serialization and DCMS link matching |
| `Bookmarks-ctx.tsx` | List and debounced persistence |
| `BookmarksPanel.tsx` | Star, reorder controls and expandable notes |

Membership compares the decoded destination path. The [reorder controls](../../../src/core/ui-foundation/reorder/)
update array order and preserve expanded rows and caret position. Expanded rows persist through
view state.

The panel writes percent-encoded links and accepts either spelling. The store's JSON link fixer handles both spellings when rewriting destinations.
