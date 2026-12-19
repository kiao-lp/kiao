---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# View state (`src/core/view-state/`)

Part of the [Dashboard solution design](../../README.md).

View state stores global preferences, folder views and file-specific plugin settings server-side.
It restores the interface after navigation, reload and a full-page OIDC redirect. Toolbar
placement and selection are global for each screen size. Ordinary token renewal keeps
`DashboardApp` mounted.
Feature flags belong in `dashboard.json`, separate from UI state.

## Screen sizes

`viewStateDocFor` selects `dashboard-view-state-small.json` at viewport widths **up to
1,024 CSS pixels**, including a desktop window docked to half of a Full HD screen.
Wider windows use `dashboard-view-state.json`.

Crossing the breakpoint loads the selected document on first use. The open editor stays
mounted while preferences switch. Returning across the breakpoint restores the other
document's in-memory state, including edits still being saved.

### Config documents

View state uses worker's [config-document contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/config-documents.md)
for storage, allowed names and validation. This component owns screen-size selection and persistence.

| File | Responsibility |
| --- | --- |
| [viewStateModel.ts](../../../../src/core/view-state/viewStateModel.ts) | Pure model, default merging, bounded file entries and cross-tab merges |
| [ViewState-ctx.tsx](../../../../src/core/view-state/ViewState-ctx.tsx) | Viewport selection and startup readiness |
| [viewStateDocument.ts](../../../../src/core/view-state/viewStateDocument.ts) | Loading, subscriptions and writes for one screen size |
| [useViewState.ts](../../../../src/core/view-state/useViewState.ts) | File, folder and global scoped hooks |

```tsx
const [view, setView] = useFileViewState('pdf', { pageNumber: 1, zoom: 1 });
setView({ pageNumber: 4 }); // patch; stored values merge over defaults
```

Use one hook per scope key. Persist modes that are safe to reopen.

## Loading and persistence

- `DashboardApp` starts `ViewStateProvider` with `waitForLoad={false}` alongside configuration.
  `ViewStateReady` gates interfaces after plugin assembly so hooks see saved values at mount.
  Used alone, the provider gates its children by default.
- A missing document uses defaults. An unreadable document uses defaults **and disables writes**
  to avoid overwriting valid state after a backend failure.
- Writes debounce for **1.5 seconds**, flushing on screen-size changes, unmount, page unload and tab hiding.
  Changes to a scope schedule a write.
- Before writing, reread the server document and apply this browser tab's dirty scopes,
  preserving updates from other tabs.
- Retain the **300 most recently accessed files** to bound document size.

`global.toolBars` holds tab placement and selection, area visibility, central-area configuration
and column proportions. File entries hold plugin settings such as panes and zoom.
See [tool bars](../dashboard-ui/tool-bars.md).

Browser storage holds unsaved editor snapshots (`<plugin>.snapshot:<path>`) and the template
KEL heap. The Conversations panel uses session storage to resume the selection in each tab.
OIDC manages its own storage keys. [Conversation selection](../../plugins/hybridflow/conversations.md)
