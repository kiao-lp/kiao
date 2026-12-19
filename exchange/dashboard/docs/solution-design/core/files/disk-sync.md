---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Following the file on disk (`src/core/files/disk-sync/`)

Part of the [Dashboard solution design](../../README.md).

An open file follows external edits, including agent writes and `git pull`. The shared
[`useDocumentFileSync`](../../../../src/core/files/disk-sync/useDocumentFileSync.ts) hook
combines guarded reads, autosave and disk checks. See [saving](../../saving.md) for writer rules.

## Document and text interfaces

`useDocumentFileSync(path, { parse, serialize })` exposes:

| Value | Purpose |
| --- | --- |
| `doc`, `onDocChange` | Parsed document and structural edits |
| `text`, `onTextChange` | Source text preserved as typed, without reserialization |
| `loading` | Initial read state |
| `readError` | Read failure exposed to the editor |
| `checkNow()` | Request a disk check before the next polling interval |

The codec throws for invalid documents. Invalid text gives `doc: null` on load or reload;
while typing, a parse failure retains the last valid document and still saves the source.
A missing file starts as empty text and is created by the first write, allowing codecs to
support optional sidecars. Late reads for a file already left are discarded.

`useTextFileSync(path)` uses the identity codec for `markdown-edit`, `text-edit` and
`code-edit`. Structured editors supply their own codecs. Mindmap also keeps transient drag
state: `setMindmap` redraws during a gesture; `saveMindmap` calls `onDocChange` at its end.
Incoming documents are adopted, with object identity distinguishing the editor's own writes.

## Disk checks and conflicts

Visible tabs poll file metadata every **two seconds**. A changed modification time triggers
one text read; comparison with local text and the last synchronized text decides the result
([diskSync.ts](../../../../src/core/files/disk-sync/diskSync.ts)):

| Disk text | Local editor | Result |
| --- | --- | --- |
| Equals local text | Any | In sync |
| Differs | Equals the last synchronized text | Reload from disk |
| Differs | Has unsaved edits | Keep local edits and warn once per disk state |

Continuous typing can keep a trailing debounce pending indefinitely, so the conflict window
can exceed one second. Hidden tabs are not polled.

## Optional merge codec

A codec may implement `merge(base, ours, theirs)` for cooperating writers. If all three
texts parse and merging succeeds, the result is displayed and saved. Otherwise local edits
remain and the conflict is reported. Merge serialization may reformat source text.

A merge codec also checks metadata before saving, so an external write since the last poll
can be merged first. This adds one metadata request per save.

No current file editor supplies a merge codec. Hybridflow uses
[boardMerge.ts](../../../../src/plugins/hybridflow/boardMerge.ts) to reconcile local edits with
board records from hybridflow-store.

## Conditional writes

Use `{ conditionalWrites: true }` as the third argument when another editor can write the
same existing file. The read captures a Worker revision, and each successful save returns
the revision for the next one. A conflict leaves the draft available to copy and reports
the change. [Worker file API](../../../../../../agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/files.md)

## Ordering constraints

- Read modification time **before** text. Reversing them can label stale text with a newer
  timestamp and hide the external write.
- Serialize writes in edit order. A successful write advances the synchronized text. Disk
  checks resume after the write and discard reads superseded by a save or another disk check.
- After asynchronous checks, write the editor's **current** text, which may already include a
  poll's merge. A delayed write of the scheduled text would undo that merge.
- On navigation, flush to the original path, wait for pending writes before reading, and check
  the active path after asynchronous work. A failed load must not expose the previous document
  for editing at the new path.

Bookmarks, tags and architecture sources load their JSON lists on demand. Their shared writer
flushes before an explicit reload and retries a failed write before replacing local data.
A missing file gives an empty list. An unreadable file or invalid JSON array leaves the last
list available and signals a read error. The panel keeps edits made while a read is in flight.
[Panel guides](../../../../src/plugins/README.md)
