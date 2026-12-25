---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# File optimizations solution design

Part of the [Dashboard solution design](../../README.md).

| Design | Covers |
| --- | --- |
| [File optimizations](file-optimizations.md) | Scanning, folder and name choices, consolidation and large-file deletion |

The plugin contributes an on-demand Tools panel over the active central tab. Changes refresh
file listings and scan results. [File optimizations user guide](/docs/user-manual/dcms/files.md#file-optimizations)

| File | Responsibility |
| --- | --- |
| `index.tsx` | Plugin manifest and menu contribution |
| `FileOptimizationsView.tsx` | Scan state and report tabs |
| `useFileOptimizations.ts` | Worker requests, consolidation and deletion |
| `duplicatesModel.ts` | Choices and consolidation plans |
| `DuplicatesTab.tsx`, `BigFilesTab.tsx` | Reports and confirmations |
