---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Git

Use the [file service routes](/operation/worker/internal/files/http/routes.go)
and [client](/reference/kiao-worker/src/client.ts) for Git requests.
Compare `HEAD`, the [index](/operation/worker/docs/endpoints.md#git) and the working
tree separately. The [Git panel](/exchange/dashboard/docs/core/git/git-panel.md)
explains which comparisons are editable.

Batch staging and unstaging take repository-relative paths. Staging everything
includes deletions. Unstaging leaves the working tree intact. Reverting everything
discards unstaged changes and untracked files while keeping the index.

A failed git command is **not** an HTTP error: it comes back `200` with
`{"ok": false, "output": "<combined stdout/stderr>"}`.

`/git/consolidate` is the one call that rewrites history: it squashes the branch into a single root
commit, optionally force-pushes that rewrite to the upstream (`pushRemote`), then expires the
reflogs and prunes every unreachable object — the point being the disk space that history holds.
Its `output` is a report (what was squashed, what was pushed, before/after size, which refs still
hold older commits), not raw git output. It leaves the index and the working tree untouched, it
answers only when the repacking is done — minutes on a large store, so give it a proxy timeout to
match — and a requested push that fails stops it before anything is pruned, leaving the old commits
recoverable from the reflog.
