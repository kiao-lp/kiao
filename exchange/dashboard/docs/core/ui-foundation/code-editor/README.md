---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Code editors

Import from `@kiao-dashboard-core`; `@kiao-dashboard-kit/code-editor` remains an alias to the same implementation.
These components own no file state or layout; their callers supply `value` and `onChange`.
They follow the foundation's `ThemeProvider`.

- `CodeMirrorEditor` provides the single-document surface, with shared styling, wrapping,
  search and editor options. Adapters supply language support and document commands.
- `CodeMirrorTextEditor` uses the surface without gutters or bracket assistance.
- `CodeMirrorCodeEditor` selects syntax highlighting from `path`, defaulting to JSON
  without one. `extensions` adds CodeMirror behavior to that instance.
- `CodeMirrorJsonEditor` adds JSON syntax diagnostics and schema completion. Pass a `schema` object or boolean for validation and property/value suggestions. A document `$schema`, when present, selects the schema.
- `JSON_SCHEMA_META_SCHEMA` selects the bundled Draft 2020-12 meta-schema for editing
  schemas themselves. Draft 4, 6, 7 and 2019-09 declarations also use bundled meta-schemas.
- Markdown and ArchDia source share the Markdown grammar and fenced-code highlighting.
  The Markdown adapter adds heading folding, formatting commands and internal link handling.
  The ArchDia adapter enables built-in completion. Its host owns diagram parsing and persistence.

For a text field, use the same component with `height="auto"`, `minHeight="80px"`,
`maxHeight="240px"` and `lineNumbers={false}`. It also accepts `placeholder`,
`readOnly`, `autoFocus`, `onEditor` and additional `extensions`.

For a document source view, call `useFileCodeZoom()` from `@kiao-dashboard-core`.
Pass its `zoom` as `fontScale` to the editor to scale the text and line numbers relative
to the theme's editor font size. Spread the same result onto `CodeZoomControl` and show
the control in the toolbar while the source view is visible. File view state remembers
the source size independently of the preview or canvas size.

```tsx
import { CodeMirrorJsonEditor, type JsonSchema } from '@kiao-dashboard-core';

const settingsSchema: JsonSchema = {
    type: 'object',
    properties: { mode: { enum: ['draft', 'ready'] } },
    required: ['mode'],
};

<CodeMirrorJsonEditor
    value={text}
    onChange={setText}
    schema={settingsSchema}
    height="auto"
    minHeight="80px"
    maxHeight="240px"
    lineNumbers={false}
/>;
```

Keep schema objects and extension arrays stable between renders. Changing `schema`
reconfigures assistance for that instance. Every instance has its own language service;
validation and completion share a parsed snapshot. Completion works with incomplete JSON.
Ctrl+Space opens suggestions; Enter accepts one and Tab visits snippet placeholders.

The integration uses `vscode-json-languageservice` and bundled meta-schemas, without
network requests. Local `$ref` pointers within a supplied schema are resolved. External
schema loading is not configured; unresolved schema declarations/references appear as
diagnostics. The default meta-schema applies when a schema document omits `$schema`.

`jsonSchemaExtensions(schema)` exposes the same assistance for an existing CodeMirror
instance with the JSON language. It has no dependency on the JSON Schema file plugin.

[TextComparison](comparison.md) uses `MergeView` for two synchronized editor panes and change navigation.
