---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Files solution design

Part of the [Dashboard solution design](../../README.md).

- [File tree](file-navigators.md) : load branches, reveal files and refresh cached state after changes.
- [File drag and drop](file-drag-drop.md) : handle store paths, drop targets and link insertion.
- [Disk synchronization](disk-sync.md) : implement reads, autosave, external edits and optional merge codecs.
- [Upload review](upload-review.md) : stage uploads and plan imports from review choices.

The [saving rules](../../saving.md) apply to all Dashboard writers.

## Folder index

Opening a folder selects its first listed `Index` document, such as `Index.md` or
`Index.mmap.json`. Keep the [match case-sensitive](../../../src/core/files/navigation/useIndexAutoOpen.ts)
so a source directory containing `index.ts` still opens as a listing. Closing the index
or walking up from a descendant returns to the listing.

## Server actions

Use the [provider contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/file-actions.md)
to add a context-menu action. Keep the browser and worker applicability tests aligned.
If the server is unavailable or has no actions, the menu still works without them.

Use the same action from an editor button when the provider can resolve the document
from its path. For a builder without an action endpoint, the editor posts the open
document directly. Keep provider routing out of the browser.
[Integration sequence](/docs/solution-design/file-actions.md)
