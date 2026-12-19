---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Internal links

Part of the [Dashboard solution design](../../README.md).

Use DCMS links for document references such as `/docs/guide.md`. Dashboard adds its mount
point at display time so the document can move between deployments. See the
[DCMS concept catalog](../../../../../../agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/document-store.md).

[internal-links.ts](../../../../src/core/navigation/internal-links.ts) handles links at the Dashboard boundary.

| Helper | Use |
| --- | --- |
| `normalizeDocumentLink` | Remove the current origin and mount from Dashboard hrefs. For a file or folder this produces a DCMS link. Preserve external URLs and document-relative links. |
| `encodedDcmsLinkOf` | Convert a file API path to a percent-encoded DCMS link for a Markdown destination. |
| `resolveInternalLink` | Add the mount point to a DCMS or Hybridflow link for display. |
| `internalPathOf` | Return the router path for a Dashboard href or `null` outside the app. |
| `storePathOfHref` | Return the decoded file API path for a Dashboard href, dropping query and fragment. |

The mount comes from Vite's `BASE_URL` (`VITE_BASE_PATH`, default `/dashboard/`), shared with
router basename and OIDC redirect. A rendered href such as `/dashboard/docs/guide.md` is
relative to the web origin.
`ConfiguredMarkdown` resolves ordinary anchors after custom `prefix::` handling; embed
renderers such as `template::` own their own resolution.

[InternalLinkNavigator](../../../../src/core/files/navigation/InternalLinkNavigator.tsx) intercepts
internal anchor clicks once at application level, including diagram tooltips and plugin-written
anchors. It listens during bubbling and respects `defaultPrevented`, so React Router links and
plugin click handlers retain control.

## Hybridflow links

The Hybridflow plugin claims `/hybridflow/boards` and its descendants. Use
`hybridflowLinkOf` and `parseHybridflowLink` from `kiao-worker/utils` for portable destinations.
Dashboard adds the same mount point as for DCMS links. Markdown previews check `matchAppRoute`
before offering file navigation. The worker excludes the reserved prefix from file link repair. [Board and node navigation](../../plugins/hybridflow/board-ui.md)

## Writing DCMS links

Use `dcmsLinkOf` and `storePathOf` from `kiao-worker/utils` to convert between file API
paths and raw DCMS links. For example, **Copy DCMS link** copies `/docs/guide.md`, while
**Copy markdown link** copies `[guide.md](/docs/guide.md)` with a Markdown destination.
Structured fields such as the task folder (`settings.folder`) also accept DCMS links.

The [link fixer](../../../../../../operation/worker/internal/files/refactor/linkfix.go)
matches DCMS links at token boundaries to avoid rewriting fragments of source paths and
external URLs. Use DCMS links for references that should follow a rename. Dashboard still
opens legacy hrefs with its mount point. That prefix prevents link repair.
