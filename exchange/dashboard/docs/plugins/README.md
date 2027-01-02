---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Dashboard plugins

Delivered plugins live in `src/plugins/<id>/index.tsx` and are listed in
[catalogue.json](../../src/plugins/catalogue.json). External projects join the same catalogue through
`VITE_PLUGIN_PATHS`. The build selects what ships; the store selects what loads.
Plugins may handle file types or provide panels, application pages and other contributions.
Only the plugin's `id` is required; `fileConfigFor` is optional.

For a plugin without a guide, start with its manifest. The `fileConfigFor` and
`fileExtensions` fields define file claims.

- [Dashboard guide](../README.md) : find shared engines and component guides.
- [Authoring guide](authoring.md) : write or extend a plugin.
- [Runtime contract](../core/extensibility/plugins-runtime.md) : check manifest rules, resolution and capabilities.
- [Plugin assembly](../plugins-assembly.md) : change builds or add an external project.
- [Design rules](../plugins-rules.md) : decide where behavior belongs.
- [Activity log](activity-log/README.md) : record time and configure the log.
- [ArchDia](archdia-edit/README.md) : edit diagrams.
- [Architecture](code-adjacent-architecture/README.md) : search registers and manage sources.
- [Bookmarks](bookmarks/README.md) : manage the panel and bookmark storage.
- [Conversations](hybridflow/conversations.md) : understand the composer and transcript.
- [Demo](demo/README.md) explains script editing, timed overlays and audio playback.
- [File optimizations](file-optimizations/README.md) : review duplicates and large files.
- [Hybridflow](hybridflow/README.md) : work with boards, conversations and agents.
- [Images](image-view/README.md) : view images and navigate between them.
- [JSON Schema](json-schema-edit/README.md) : edit schemas.
- [Markdown](markdown-edit/README.md) : manage metadata and exports.
- [Movies and audio](movie-edit/README.md) : control playback, segments and sidecar files.
- [SVG](svg-edit/README.md) : edit the canvas and source.
- [Tags](tags/README.md) : manage tag words, colors and the picker.
- [3D models](three-d-model-view/README.md) : view and inspect GLB files.
- [TTS scripts](ttst-edit/README.md) : select voices and generate speech.
