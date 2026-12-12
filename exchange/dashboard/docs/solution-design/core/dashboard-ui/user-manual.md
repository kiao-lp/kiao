---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# User manual

[The manual](/docs/user-manual/README.md) is the source for Dashboard help. Vite imports its
Markdown and images into the Dashboard build. The reader shares the Markdown preview renderer,
heading IDs, passage highlighting and zoom behavior with the document editor.

The `manual` query parameter holds the path within `docs/user-manual` and, when present, the
heading or `#text=` fragment. Manual links keep the workspace path, query and fragment. The
copy command builds a link from the Dashboard mount and the manual address alone. Links within
the manual open in its movable tab. Relative references outside the manual resolve against the
published Kiao repository.

Declare `documentation` on a toolbar tab, a stacked panel or a file-type view’s `LayoutContent`
to add contextual topics. The documentation button is the last action in the tab strip.
Each topic has a menu label and a manual-relative `page`, such as
`hybridflow/playing-flow-nodes.md#the-chain-runs-panel`. Use the same page from related panels
and link to the section each reader needs. **Tools → User manual** opens `README.md`.
