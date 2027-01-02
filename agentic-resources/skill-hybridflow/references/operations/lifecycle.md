---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Archive and delete

Read when archiving or deleting objects. Apply the shared [editing rules](../operations.md)
and refresh the affected references before removal.

Archiving a board or flow node is reversible. Board listings omit archived boards by default.
Archiving a flow node removes it and its links from the active board. You can connect a new
predecessor immediately. The store keeps the record for statistics and restoration. To find
it, use `hybridflow_search` with `archived: true`. To restore it, send `archived: false` with
`board_patch_card`. The store checks the remaining links against the current board. A conflict
leaves the node archived and the active links unchanged.

Deletes are permanent. Delete only within the user's authorized scope; otherwise obtain agreement
on the objects to remove. Inspect references before deleting:

| Object | Effect |
|---|---|
| Board | Removes its cards and workflows. |
| Cards | Removes incoming links from surviving cards. Deleting a schema leaves missing schema ids on task outputs, refusing their next play until repaired. |
| Workflow | Ungroups its members and retains them. |
| Agent | Inspect clone deletion risks, obtain owner confirmation, then delete using its state fingerprint. Tasks keep the reference; reinstall its repository or choose another agent. |
| Runner | Check and replace any task pins to that runner. |
