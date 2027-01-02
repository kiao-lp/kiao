---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Git panel

Part of the [Dashboard solution design](../../README.md).

Git is a core integration gated by `gitEnabled`, because it owns application diff mode.

Keep the latest requested status when polls complete out of order.

The diff target carries the comparison selected by the row. **Staged Changes** compares `HEAD`
to the index in two read-only panes. **Changes** compares the index to the editable working copy.
For a merge conflict, the editable comparison uses `HEAD` because the index has no merged entry.
The working-copy draft survives switching between the two rows for the same file.

Changes → More actions offers consolidation into one commit to reclaim history space.
For a tracking branch it also force-pushes the rewrite; confirmation describes this irreversible
operation. Its result needs a modal report rather than a transient toast.
