---
name: kiao-file-store-migrations
description: Write, review or stage a KIAO migration for a persisted DCMS document format shared by a client and worker.
---

# DCMS file-store migrations

Read the [migration contract](/docs/solution-design/partitions/dcms/migrations.md) for stable source identity, format-based selection, exclusions, checksums, staging and cutovers. Use `kiao-dcms` for document, link and path semantics.

## Authoring

1. Select the source and use the next number above its baseline and all active scripts.
2. Copy [the migration template](/migrations/migration-template.js). Select by document shape, not filename alone.
3. Use `loadIgnore(root)`/`scan(...)` for [`.kiao-files` migration exclusions](/docs/solution-design/partitions/dcms/document-store.md#kiao-files). Never rewrite arbitrary reachable
   files or blindly replace substrings. Ask with the path list if the intended document format is uncertain.
4. Leave unrelated, invalid and already-current documents unchanged. A second run must preserve
   their bytes. Report changed paths/counts, unresolved references, collisions and skipped shapes.
5. For renames, use the shared link fixer to match DCMS links at token boundaries, with support
   for raw and percent-encoded spellings and child suffixes. It encodes new spaces in Markdown
   destinations and preserves raw JSON values.
   Decide collisions **before** rewriting links, then rewrite links before moves so retries can
   reconstruct unfinished moves. Never overwrite an occupied destination.
6. Add focused fixtures/tests under `migrations/test/` and pin the script in [active checksums](/migrations/test/active-checksums.json) before
   delivery. Applied scripts and their meaning are immutable outside a [checked baseline transition](/docs/solution-design/partitions/dcms/migrations.md#execution-and-ledger).
7. Rehearse on a copy of a real store, read the document diff, exercise a failed run and restart.

```sh
node --test migrations/test/*.test.js
cd operation/worker && go test ./internal/files/
```
