---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Tags

[Board guide](README.md)

Tasks carry tag words directly:

```json
{ "id": "task-1", "title": "Write the plan", "tags": ["bug", "ui"] }
```

The tags plugin supplies optional colors and controls through `tags.ui`. Unknown words still
appear in neutral grey and retain their meaning across stores. Tags wrap below the title.
Both task editors offer the picker; entering a new word adds it to the store catalogue.

## The tag catalogue

Open **Tools → Tags** to add labels and choose their colors. Use the row controls to rename,
reorder or delete catalogue entries. Focus a row's grip and press **↑** or **↓** to move it.
If a name is already taken, correct it in the same field. The catalogue lives in
`kiao-user-config/tags.json`.
Renaming or deleting an entry leaves existing tags on documents and cards. A word without a
catalogue entry appears in grey until you add it again.

Use **Refresh tags** in the panel toolbar to reread the catalogue while you work. If reading
or saving fails, use **Try again**. Unsaved changes stay in Dashboard for the retry.

## The filter above the board

The canvas offers the board's own tags in alphabetical order. Multiple selected chips match
**any** selected word. It shows the visible/total count and a clear control. Boards with no
tags, or assemblies without `tags.ui`, omit the row.

Filtering changes no board data or persisted view state. It belongs to the open board and
resets when leaving it. Hidden nodes retain their data and execution state, but marks on them
are excluded from all gestures. Arrows with a hidden endpoint are not drawn.

The runner preserves tags when updating nodes and ignores their meaning. Synchronization
merges tag edits like other user-authored fields.
