#!/usr/bin/env python3
"""Read and edit SharePoint Online content from a KIAO worker."""

import argparse
import json
import re
import sys
from pathlib import Path
from urllib.parse import quote, unquote

from sharepoint_client import GraphClient, SharePointError, https_url, read_config, require_current_etag


SEARCH_TYPES = {"page": "driveItem", "file": "driveItem", "item": "listItem"}
PAGE_CAST = "microsoft.graph.sitePage"
PAGE_TYPE = f"#{PAGE_CAST}"
TEXT_PART_TYPE = "#microsoft.graph.textWebPart"


def segment(value):
    if not value.strip() or value in (".", "..") or any(char in value for char in "/\\\r\n"):
        raise SharePointError("Use the Graph ID for this resource.")
    return quote(value, safe=",!")


def site_path(args):
    return f"/sites/{segment(args.site)}"


def site_get(client, args):
    if "://" not in args.site:
        return client.json("GET", site_path(args))
    url = https_url(args.site)
    if not url.hostname.endswith(".sharepoint.com"):
        raise SharePointError("Use the HTTPS URL of a SharePoint Online site.")
    path = "/".join(segment(unquote(part)) for part in url.path.strip("/").split("/") if part)
    target = f"{url.hostname}:/{path}" if path else url.hostname
    return client.json("GET", f"/sites/{target}")


def search(client, args):
    if not args.query.strip():
        raise SharePointError("Provide a search query.")
    if client.app_only and not client.region:
        raise SharePointError("Application search requires searchRegion in the worker sharepoint.json.")
    query = f"({args.query}) AND filetype:aspx" if args.kind == "page" else args.query
    request = {"entityTypes": [SEARCH_TYPES[args.kind]], "query": {"queryString": query},
               "from": args.offset, "size": args.limit}
    if client.region:
        request["region"] = client.region
    data = client.json("POST", "/search/query", body={"requests": [request]})
    containers = [container for result in data["value"] for container in result["hitsContainers"]]
    hits = [hit for container in containers for hit in (container.get("hits") or [])]
    more = any(container.get("moreResultsAvailable") for container in containers)
    return {"items": hits, "nextFrom": args.offset + len(hits) if more and hits else None}


def page_path(args):
    return f"{site_path(args)}/pages/{segment(args.page)}/{PAGE_CAST}"


def page_query(args):
    query = {"$select": "id,name,title,webUrl,publishingState"}
    if args.name:
        name = args.name.replace("'", "''")
        query["$filter"] = f"name eq '{name}'"
    return query


def page_get(client, args):
    return client.json("GET", page_path(args), query={"$expand": "canvasLayout"})


def page_edit(client, args):
    changes = {name: value for name in ("title", "description") if (value := getattr(args, name)) is not None}
    if not changes:
        raise SharePointError("Pass --title or --description.")
    path = page_path(args)
    require_current_etag(client.json("GET", path), args.etag)
    return client.json("PATCH", path, body={"@odata.type": PAGE_TYPE, **changes})


def page_publish(client, args):
    path = page_path(args)
    require_current_etag(client.json("GET", path), args.etag)
    client.json("POST", path + "/publish")
    return {"id": args.page, "publicationRequested": True}


def part_edit(client, args):
    html = args.html_file.read_text(encoding="utf-8")
    page = page_path(args)
    part = f"{page}/webParts/{segment(args.part)}"
    response = client.json("GET", part)
    existing = response.get("value", response)
    if not isinstance(existing, dict):
        raise SharePointError("Microsoft Graph returned an unexpected web part response.")
    if "innerHtml" not in existing and not existing.get("@odata.type", "").lower().endswith(".textwebpart"):
        raise SharePointError("Use the ID of an existing text web part.")
    require_current_etag(client.json("GET", page), args.etag)
    return client.json("PATCH", part, body={"@odata.type": TEXT_PART_TYPE, "innerHtml": html})


def list_path(args):
    return f"{site_path(args)}/lists/{segment(args.list)}"


def item_path(args):
    return f"{list_path(args)}/items/{segment(args.item)}"


def item_query(args):
    query = {"$expand": "fields"}
    if args.filter:
        query["$filter"] = args.filter
    return query


def item_edit(client, args):
    try:
        fields = json.loads(args.fields_file.read_text(encoding="utf-8"))
    except ValueError:
        raise SharePointError("Use a UTF-8 JSON file containing the fields to update.") from None
    if not isinstance(fields, dict) or not fields:
        raise SharePointError("Pass a nonempty JSON object of column names and values.")
    return client.json("PATCH", item_path(args) + "/fields", body=fields, etag=args.etag)


def file_path(args):
    return f"/drives/{segment(args.drive)}/items/{segment(args.item)}"


def children_path(args):
    drive = f"/drives/{segment(args.drive)}"
    parent = f"/items/{segment(args.folder)}" if args.folder else "/root"
    return drive + parent + "/children"


def file_rename(client, args):
    return client.json("PATCH", file_path(args), body={"name": args.name}, etag=args.etag)


def integer_between(low, high):
    def parse(value):
        try:
            number = int(value)
            if low <= number <= high:
                return number
        except ValueError:
            pass
        raise argparse.ArgumentTypeError(f"choose an integer from {low} to {high}")
    return parse


def entity_tag(value):
    if not re.fullmatch(r'(?:W/)?"[\x21\x23-\x7e]+"', value):
        raise argparse.ArgumentTypeError('copy the ETag exactly, including its double quotes')
    return value


def collection_action(add, name, description, path, *keys, query=None):
    def run(client, args):
        return client.collection(path(args), query=query(args) if query else {},
                                 cursor=args.cursor, limit=args.limit)

    command = add(name, description, run, *keys)
    command.add_argument("--limit", type=integer_between(1, 500), help="requested page size for the first request")
    command.add_argument("--cursor", help="nextCursor from the same list command")
    return command


def parser():
    cli = argparse.ArgumentParser(description=__doc__)
    resources = cli.add_subparsers(dest="resource", required=True)

    def resource(name, description):
        actions = resources.add_parser(name, help=description).add_subparsers(dest="action", required=True)

        def action(name, description, run, *keys):
            command = actions.add_parser(name, help=description, description=description)
            for key in keys:
                command.add_argument(key)
            command.set_defaults(run=run)
            return command
        return action

    def etag(command):
        command.add_argument("--etag", type=entity_tag, required=True, help="ETag of the version you reviewed")
        return command

    indexed = resources.add_parser("search", help="Search indexed SharePoint content using KQL")
    indexed.set_defaults(run=search)
    indexed.add_argument("query")
    indexed.add_argument("--kind", choices=SEARCH_TYPES, default="page")
    indexed.add_argument("--from", dest="offset", type=integer_between(0, 2_147_483_647), default=0)
    indexed.add_argument("--limit", type=integer_between(1, 500), default=20)

    site = resource("site", "Resolve or discover SharePoint sites")
    site("get", "Get a site by its URL or Graph ID", site_get, "site")
    collection_action(site, "search", "Find SharePoint sites by keyword", lambda _: "/sites", "query",
                      query=lambda args: {"search": args.query})

    page = resource("page", "Read or edit modern site pages")
    command = collection_action(page, "list", "List modern pages at a site",
                                lambda args: f"{site_path(args)}/pages/{PAGE_CAST}", "site", query=page_query)
    command.add_argument("--name", help="exact filename including .aspx")
    page("get", "Read a page with its canvas and web parts", page_get, "site", "page")
    command = etag(page("edit", "Edit a page's title or description", page_edit, "site", "page"))
    command.add_argument("--title")
    command.add_argument("--description")
    etag(page("publish", "Submit the reviewed page draft for publication", page_publish, "site", "page"))

    part = resource("part", "Edit text web parts on modern pages")
    command = etag(part("edit", "Replace one text web part's HTML", part_edit, "site", "page", "part"))
    command.add_argument("--html-file", type=Path, required=True)

    listing = resource("list", "Discover lists and their columns")
    collection_action(listing, "list", "List a site's SharePoint lists",
                      lambda args: f"{site_path(args)}/lists", "site")
    collection_action(listing, "columns", "List the columns of a SharePoint list",
                      lambda args: f"{list_path(args)}/columns", "site", "list")

    item = resource("item", "Read and edit list entries")
    command = collection_action(item, "list", "List entries and their fields",
                                lambda args: f"{list_path(args)}/items", "site", "list", query=item_query)
    command.add_argument("--filter", help="OData filter, such as fields/Status eq 'Open'")
    item("get", "Read one list entry and its fields", lambda client, args: client.json(
        "GET", item_path(args), query={"$expand": "fields"}), "site", "list", "item")
    command = etag(item("edit", "Update selected list columns", item_edit, "site", "list", "item"))
    command.add_argument("--fields-file", type=Path, required=True)

    drive = resource("drive", "Discover document libraries")
    collection_action(drive, "list", "List a site's document libraries",
                      lambda args: f"{site_path(args)}/drives", "site")

    file = resource("file", "Read and edit document library files")
    command = collection_action(file, "list", "List files and folders in a document library", children_path, "drive")
    command.add_argument("--folder", help="Graph folder ID, defaults to the library root")
    file("get", "Read file metadata", lambda client, args: client.json("GET", file_path(args)), "drive", "item")
    command = file("download", "Download a file to a new local path", lambda client, args: client.download(
        file_path(args), args.output), "drive", "item")
    command.add_argument("--output", type=Path, required=True)
    command = etag(file("replace", "Replace an existing file's content", lambda client, args: client.replace(
        file_path(args), args.source, args.etag), "drive", "item"))
    command.add_argument("--source", type=Path, required=True)
    command = etag(file("rename", "Rename a file or folder", file_rename, "drive", "item"))
    command.add_argument("--name", required=True)
    return cli


def main():
    args = parser().parse_args()
    try:
        result = args.run(GraphClient(read_config()), args)
        print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))
    except SharePointError as error:
        print(json.dumps({"error": str(error), **error.details}), file=sys.stderr)
        return 1
    except (KeyError, TypeError):
        print(json.dumps({"error": "Microsoft Graph returned an unexpected response shape."}), file=sys.stderr)
        return 1
    except (OSError, ValueError) as error:
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
