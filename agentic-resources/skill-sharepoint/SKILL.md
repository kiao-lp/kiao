---
name: sharepoint
description: Find, read and edit SharePoint Online pages, text web parts, list entries and library files. Use for Microsoft Graph searches, SharePoint site links, Site Pages, lists and document libraries on a KIAO worker.
---

# SharePoint

Set `SP` to the absolute path of [scripts/sharepoint.py](scripts/sharepoint.py) in this
skill directory. Run it with Python 3.11 or later.

```bash
python3 "$SP" site get https://example.sharepoint.com/sites/Engineering
python3 "$SP" search 'deployment path:"https://example.sharepoint.com/sites/Engineering"' --kind page
python3 "$SP" page list "$SITE" --name Deployments.aspx
python3 "$SP" page get "$SITE" "$PAGE"
python3 "$SP" part edit "$SITE" "$PAGE" "$PART" --etag "$ETAG" --html-file edited.html
python3 "$SP" list list "$SITE"
python3 "$SP" item get "$SITE" "$LIST" "$ITEM"
python3 "$SP" drive list "$SITE"
python3 "$SP" file list "$DRIVE"
```

**Resolve the target.** Use the Graph site `id` from `site get`. To find a page from a
link or search result, use its `.aspx` filename in `page list` and match the `webUrl`.
Use the resulting page `id` with `page get`. Choose a text part by its `id` and
`innerHtml` in the returned `canvasLayout`.

**Review before editing.** Read the target and pass its `eTag` or `@odata.etag` verbatim
as `--etag`, including embedded quotes. Edit the smallest relevant part or field set.
Reread after a write or a conflict. Use `page publish` when the user requests publication,
with the ETag of the draft you reviewed.

List results contain one page in `items`. Repeat the same list command with `--cursor`
and `nextCursor`. For indexed search, use `--from` with `nextFrom` and keep the query
and kind fixed. Confirm search hits by reading the source item.

- Read [operations](references/operations.md) for page edits, list fields, library files and search IDs.
- Read [worker setup](references/setup.md) for authentication and permission errors.
- Use `COMMAND --help` or `RESOURCE ACTION --help` for arguments.
