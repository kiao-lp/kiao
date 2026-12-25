---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Runtime configuration (`src/core/config/`)

Part of the [Dashboard solution design](../../README.md).

[DashboardConfigProvider](../../../src/core/config/DashboardConfig-ctx.tsx) loads
`dashboard.json` through `WorkerClient.getConfigJson` before rendering children.

| Input | Result |
| --- | --- |
| Existing document | Normalize fields and alias names |
| Missing document (404) | Seed and use defaults |
| Other read/parse error | Open with defaults |
| `chatEnabled` or `gitEnabled` | Enabled unless explicitly `false` |
| Absent `plugins` list | Load the default plugins available in the build |
| Empty `plugins` list | Load none |

The default selection enables every available plugin except Video (`movie-edit`),
TTS scripts (`ttst-edit`), File optimizations (`file-optimizations`), 3D models
(`three-d-model-view`), Activity log (`activity-log`), Graphs (`graph-edit`), ePub
(`epub-view`), Architecture (`code-adjacent-architecture`) and Criteria × Options Matrix (`cropt-view`). Enable these
plugins in **Extensions and Components**.

The configuration controls [plugin assembly](../../plugins-assembly.md). Flags gate routes and tabs;
they do not unload manifests or providers. See
[enablement levels](../extensibility/plugins-runtime.md#the-two-enablement-levels) and
[config document storage](../view-state/view-state.md#config-documents).
