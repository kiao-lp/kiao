---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# File optimizations

The plugin contributes an on-demand Tools panel over the active central tab. Changes refresh
file listings and scan results. [File optimizations user guide](/docs/user-manual/dcms/files.md#file-optimizations)

| File | Responsibility |
| --- | --- |
| `index.tsx` | Plugin manifest and menu contribution |
| `FileOptimizationsView.tsx` | Scan state and report tabs |
| `useFileOptimizations.ts` | Worker requests, consolidation and deletion |
| `duplicatesModel.ts` | Choices and consolidation plans |
| `DuplicatesTab.tsx`, `BigFilesTab.tsx` | Reports and confirmations |

See the [solution design](../../../docs/solution-design/plugins/file-optimizations/file-optimizations.md).
