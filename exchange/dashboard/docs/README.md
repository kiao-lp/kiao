---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Dashboard

Dashboard is kiao's React/Vite frontend. Its file views form **DCMS** with the
[`worker`](../../../operation/worker/docs/README.md) files service at `/api/files`.
The **Hybridflow** plugin provides boards, conversations and agent management for
**hybridflow**. Plugins select the editor or viewer for each document.

See [local setup and access](#running-locally) to start Dashboard.

## Three source zones

| Zone | Owns | Public imports |
| --- | --- | --- |
| `src/core/` | Application framework, browsing, commands, layout and reusable UI foundation | `@kiao-dashboard-core` |
| `src/kit/` | Reusable editors, renderers and cross-plugin contracts | Explicit `@kiao-dashboard-kit/<module>` entry points |
| `src/plugins/` | Document editors, viewers, panels and app routes; one folder per plugin | The plugin's own modules |

Imports flow **`plugins → kit → core`**. Plugins can also use core directly through its
public facade. The [entry point](../src/index.tsx) can import core and kit. Neither imports
the entry point. Dashboard loads plugins through the catalogue. The entry point, core,
kit and other plugins never import a specific plugin.

Kit modules have separate entry points to avoid loading unrelated dependencies.
[tsconfig.paths.json](../tsconfig.paths.json) deliberately has no kit wildcard.

The folder browser belongs to every assembly. Git stays in core because it owns
application diff mode. Reserve fallback claims for `code-edit` and `text-edit`.

## Dashboard guides

- [Repository guide](/AGENTS.md) : build the full application.
- [KIAO documentation](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-documentation/SKILL.md) : place technical documentation and review architecture after development.
- [Test helpers](testing.md) : write and run Dashboard tests.
- [Plugin guides](plugins/README.md) : locate individual plugin documentation.
- [Plugin authoring](plugins/authoring.md) : create or extend a plugin.
- [Plugin design rules](plugins-rules.md) : decide where behavior belongs.
- [Plugin assembly](plugins-assembly.md) : select builds and import external projects.
- [Runtime contract](core/extensibility/plugins-runtime.md) : configure startup, manifests, resolution, capabilities and loading.
- [Plugin interface](../src/core/extensibility/FileBasedPlugin.ts) : check the TypeScript contract.
- [Plugin catalogue](../src/plugins/catalogue.json) : look up delivered IDs and descriptions.
- [Application shell](core/dashboard-ui/README.md) : manage panels, toolbars, commands, hotkeys, startup and contextual help.
- [Central area](core/dashboard-ui/central-area.md) : manage secondary documents and dialogs.
- [Demo](plugins/demo/README.md) explains timed subtitles and independent board highlights.
- [Files](core/files/README.md) : navigate folders, handle drops, uploads and file actions.
- [Import gate](core/import-gate/import-gate.md) : scan for secrets and redact text.
- [Internal links](core/navigation/internal-links.md) : resolve DCMS links and handle clicks under a mount path.
- [Passage links](core/text-fragment/passage-links.md) : match, highlight and copy selected text.
- [Markdown rendering](core/markdown/README.md) : check Mermaid label wrapping, size tables and resolve document-relative images.
- [Markdown editor](kit/MarkdownEditor/README.md) : embed the editor and configure visual editing, zoom and the table of contents.
- [Static versions](plugins/markdown-edit/static-versions.md) : generate Markdown with embedded diagrams from `.src.md` files.
- [Saving](saving.md) : implement autosave and document codecs.
- [Disk synchronization](core/files/disk-sync.md) : reconcile external edits and conflicts.
- [View state](core/view-state/view-state.md) : persist per-file and global settings.
- [Backend access](core/auth/backend-access.md) : configure the worker client, authentication and tokens.
- [Extensions and Components](core/toolbox/configuration-panel.md) : manage runtimes, MCP servers and plugins.
- [Background operations](background-operations.md) : review progress feedback and form locking.
- [Git panel](core/git/git-panel.md) : manage staging, comparisons and history consolidation.
- [UI foundation](core/ui-foundation/README.md) : reuse editors, split panes, lists and zoom controls.
- [Hybridflow](plugins/hybridflow/README.md) : implement board edits, typed values and conversations.
- [Illustrer un board Hybridflow](kit/board-drawing.md) présente les trois approches de rendu et leurs effets sur la publication.
- [ArchDia](kit/archdia/README.md) : work with diagram models, SVG rendering and language extensions.
- [Architecture panel](plugins/code-adjacent-architecture/README.md) : display registers, filter entries and manage sources.

## Running locally

From the repository root, start Dashboard and worker without authentication
(`VITE_NO_SECURITY=true`):

```bash
./bin/local-start-kiao.sh
```

Use Node.js 24 LTS with npm to build and test Dashboard.
To run Vite separately, build the reference libraries first
(`./bin/build-reference.sh` from the repository root) and provide a running worker.
From `exchange/dashboard/`:

```bash
npm install
npm start          # Vite, served under /dashboard
npm run build      # typecheck, plugin builds and shell → build/
npx vitest run src/core/extensibility/plugin-resolution.test.tsx  # use the affected test path
```

To build the standalone image, build the reference libraries and run
`docker build -f exchange/dashboard/Dockerfile .` from the repository root.
The image serves Dashboard at `/dashboard/`.

Run a relevant Playwright spec against the throwaway stack through the e2e runner:

```bash
cd ../../e2e
bin/run-tests.sh tests/dashboard/plugin-smoke.spec.ts
```

## Access requirements

A secured deployment requires an account in the identity provider named by
`VITE_OIDC_AUTHORITY`, an OIDC login through the public `dashboard` client, and the
`files_user` role. Access tokens authorize worker requests; see
[backend access](core/auth/backend-access.md).
