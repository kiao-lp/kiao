---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# File optimizations

[Dashboard design](../../README.md) · [User guide](/docs/user-manual/dcms/files.md#file-optimizations)

Run the [scan](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/files.md#duplicate-and-large-files)
only when the user opens the panel, asks for a new scan or changes files through
the panel. Hashing can be expensive. Keep the covered document mounted.

## Duplicate consolidation

A good filename can belong to a copy in the wrong folder. Let the user choose
the location and name independently. Group identical choices, select neither by
default and require both before confirmation.

The worker rechecks the files and repairs links. If the contents diverge or
another file takes the destination, show the worker's explanation for the
`409` response. Rescan after success.

## Large files

Show sizes relative to the largest file. List every selected path in the deletion
confirmation. Delete the batch in one request so the worker can repair links,
then refresh listings and scan results.
