---
document:
  status: APPROVED
  role: PRIMARY_SOURCE
---

# SharePoint operations

## Find a site, page or item

- Use `site get` with the team's site URL or a Graph site ID. Use `site search 'Engineering'`
  when you only have a keyword. The site ID typically contains a hostname and two GUIDs.
  [Get a site by path](https://learn.microsoft.com/en-us/graph/api/site-getbypath?view=graph-rest-1.0)
- Use `search` for indexed content. Add `path:"https://example.sharepoint.com/sites/Engineering"`
  to scope the KQL query to a site. `--kind page` adds an `.aspx` file-type filter. `--kind file`
  returns drive items, which can include folders. `--kind item` returns list entries. For a
  page, resolve the result's URL using `site get` and `page list --name`. For a list entry,
  look for `siteId` in `parentReference` and `listId` and `listItemId` in `sharepointIds`
  on the result or its parent reference. For a file, use `parentReference.driveId` and the
  drive item's `id`. Follow up with a direct read to confirm the resource and current values.
  [Microsoft Search](https://learn.microsoft.com/en-us/graph/search-concept-files)
- A recent change may take time to appear in the search index. Use `page list`, `item list`
  or `file list` to browse a known site, list or library directly.

## Edit modern pages

```bash
python3 "$SP" page get "$SITE" "$PAGE" > page.json
python3 "$SP" page edit "$SITE" "$PAGE" --etag "$ETAG" --title 'Deployment guide'
python3 "$SP" part edit "$SITE" "$PAGE" "$PART" --etag "$ETAG" --html-file edited.html
python3 "$SP" page publish "$SITE" "$PAGE" --etag "$DRAFT_ETAG"
```

`page get` includes the page layout and `publishingState`. To change a text web part,
start with its full `innerHtml`, preserve the existing markup outside the requested
change and pass the edited UTF-8 HTML file. `part edit` updates that one text web part.
Use a fresh ETag for each change. The script checks the ETag before the write, leaving
a window for simultaneous edits between the check and the update.
[Get a site page](https://learn.microsoft.com/en-us/graph/api/sitepage-get?view=graph-rest-1.0) ·
[Update a site page](https://learn.microsoft.com/en-us/graph/api/sitepage-update?view=graph-rest-1.0) ·
[Update a web part](https://learn.microsoft.com/en-us/graph/api/webpart-update?view=graph-rest-1.0)

After editing, reread the draft to verify the result and obtain its ETag. If the user
requests publication, submit that draft and check `publishingState` afterward. A site
with page approvals can leave the submission pending.
[Publish a site page](https://learn.microsoft.com/en-us/graph/api/sitepage-publish?view=graph-rest-1.0)

## Edit list entries

```bash
python3 "$SP" list columns "$SITE" "$LIST"
python3 "$SP" item list "$SITE" "$LIST" --filter "fields/Status eq 'Open'"
python3 "$SP" item get "$SITE" "$LIST" "$ITEM"
python3 "$SP" item edit "$SITE" "$LIST" "$ITEM" --etag "$ETAG" --fields-file fields.json
```

Use the column `name` from `list columns` as the JSON key. For example, `{"Status":"Done"}`
changes only `Status`. Read the column definitions to match value types. An OData filter works
best with indexed columns. A `412` means the ETag is stale. Reread and reconcile the fields
before retrying.
[List entries](https://learn.microsoft.com/en-us/graph/api/listitem-list?view=graph-rest-1.0) ·
[Update list fields](https://learn.microsoft.com/en-us/graph/api/listitem-update?view=graph-rest-1.0)

## Read and edit library files

```bash
python3 "$SP" file list "$DRIVE" --folder "$FOLDER"
python3 "$SP" file get "$DRIVE" "$ITEM"
python3 "$SP" file download "$DRIVE" "$ITEM" --output local.docx
python3 "$SP" file rename "$DRIVE" "$ITEM" --etag "$ETAG" --name revised.docx
python3 "$SP" file replace "$DRIVE" "$ITEM" --etag "$ETAG" --source revised.docx
```

Use `drive list` to find the library ID. Omit `--folder` to list its root. Download to a new
local path and use a format-aware editor for the file type. `file replace` sends the complete
file (up to 250 MB) to the existing item ID. It checks the ETag immediately before upload.
Avoid concurrent edits during replacement. Graph documents an atomic ETag precondition
for metadata updates. Protected files can require a delegated token.
[Download content](https://learn.microsoft.com/en-us/graph/api/driveitem-get-content?view=graph-rest-1.0) ·
[Rename a file](https://learn.microsoft.com/en-us/graph/api/driveitem-update?view=graph-rest-1.0) ·
[Replace content](https://learn.microsoft.com/en-us/graph/api/driveitem-put-content?view=graph-rest-1.0)

After an interrupted write, read the target to determine whether the changes took effect before
submitting another request.
