import io
import json
import sys
import tempfile
import unittest
from email.message import Message
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import sharepoint
from sharepoint_client import GRAPH_ROOT, GraphClient, SharePointError


ETAG = '"{abc},1"'
PAGE = f"{GRAPH_ROOT}/sites/site/pages/page/microsoft.graph.sitePage"
FILE = f"{GRAPH_ROOT}/drives/drive/items/item"


def json_response(data):
    return io.BytesIO(json.dumps(data).encode())


class GraphStub:
    def __init__(self, *replies):
        self.replies = iter(replies)
        self.requests = []

    def open(self, request, *, timeout):
        body = request.data.read() if hasattr(request.data, "read") else request.data
        self.requests.append((request.get_method(), request.full_url, dict(request.header_items()), body))
        response = next(self.replies)
        if isinstance(response, Exception):
            raise response
        return json_response(response) if isinstance(response, dict) else response


class SharePointTests(unittest.TestCase):
    def invoke(self, stub, *arguments, config=None):
        client = GraphClient(config or {"accessToken": "mock-delegated-token"}, opener=stub)
        args = sharepoint.parser().parse_args(arguments)
        return args.run(client, args)

    def test_client_credentials_and_page_search(self):
        stub = GraphStub({"access_token": "mock-app-token"}, {"value": [{"hitsContainers": [{
            "hits": [{"resource": {"id": "result"}}], "moreResultsAvailable": True,
        }]}]})
        result = self.invoke(stub, "search", 'guides OR "run book"', "--from", "8", "--limit", "1",
                             config={"tenantId": "example.onmicrosoft.com", "clientId": "client",
                                     "clientSecret": "fake&secret+value", "searchRegion": "EUR"})
        method, url, headers, form = stub.requests[0]
        self.assertEqual((method, url), ("POST", "https://login.microsoftonline.com/example.onmicrosoft.com/oauth2/v2.0/token"))
        self.assertEqual(parse_qs(form.decode())["client_secret"], ["fake&secret+value"])
        method, url, headers, body = stub.requests[1]
        self.assertEqual((method, url, headers["Authorization"]),
                         ("POST", GRAPH_ROOT + "/search/query", "Bearer mock-app-token"))
        self.assertEqual(json.loads(body), {"requests": [{"entityTypes": ["driveItem"],
                         "query": {"queryString": '(guides OR "run book") AND filetype:aspx'},
                         "from": 8, "size": 1, "region": "EUR"}]})
        self.assertEqual(result["nextFrom"], 9)

    def test_site_resolution_and_continuation(self):
        path = GRAPH_ROOT + "/sites/example.sharepoint.com,collection,site/pages/microsoft.graph.sitePage"
        cursor = path + "?$skiptoken=opaque%2Btoken"
        stub = GraphStub({"id": "example.sharepoint.com,collection,site"},
                         {"value": [{"id": "first"}], "@odata.nextLink": cursor},
                         {"value": [{"id": "second"}]})
        site = self.invoke(stub, "site", "get", "https://example.sharepoint.com/sites/Engineering%20Team/")
        self.assertEqual(stub.requests[0][1], GRAPH_ROOT + "/sites/example.sharepoint.com:/sites/Engineering%20Team")
        arguments = ("page", "list", site["id"], "--name", "Owner's Guide.aspx", "--limit", "1")
        result = self.invoke(stub, *arguments)
        self.assertEqual(result, {"items": [{"id": "first"}], "nextCursor": cursor})
        query = parse_qs(urlsplit(stub.requests[1][1]).query)
        self.assertEqual(query["$filter"], ["name eq 'Owner''s Guide.aspx'"])
        self.assertEqual(self.invoke(stub, *arguments, "--cursor", cursor),
                         {"items": [{"id": "second"}], "nextCursor": None})
        self.assertEqual(stub.requests[2][1], cursor)

    def test_foreign_continuation_never_receives_credentials(self):
        stub = GraphStub()
        with self.assertRaisesRegex(SharePointError, "nextCursor"):
            self.invoke(stub, "page", "list", "site", "--cursor",
                        "https://example.com/v1.0/sites/site/pages/microsoft.graph.sitePage")
        self.assertEqual(stub.requests, [])

    def test_part_edit_targets_only_the_existing_text_part(self):
        stub = GraphStub({"value": {"innerHtml": "<p>Before</p>"}}, {"@odata.etag": ETAG}, {"id": "part"})
        with tempfile.TemporaryDirectory() as temp_dir:
            html = Path(temp_dir) / "body.html"
            html.write_text("<p>Révisé</p>", encoding="utf-8")
            self.invoke(stub, "part", "edit", "site", "page", "part", "--html-file", str(html), "--etag", ETAG)
        part = PAGE + "/webParts/part"
        self.assertEqual([(method, url) for method, url, _, _ in stub.requests],
                         [("GET", part), ("GET", PAGE), ("PATCH", part)])
        self.assertEqual(json.loads(stub.requests[2][3]),
                         {"@odata.type": "#microsoft.graph.textWebPart", "innerHtml": "<p>Révisé</p>"})

    def test_stale_page_draft_stops_before_writing(self):
        for action, extra in (("edit", ("--title", "Deployment guide")), ("publish", ())):
            with self.subTest(action=action):
                stub = GraphStub({"eTag": '"{abc},2"'})
                with self.assertRaises(SharePointError) as error:
                    self.invoke(stub, "page", action, "site", "page", "--etag", ETAG, *extra)
                self.assertEqual(error.exception.details, {"status": 412})
                self.assertEqual([request[0] for request in stub.requests], ["GET"])

    def test_list_update_passes_reviewed_precondition_on_fields(self):
        stub = GraphStub({"Status": "Done"})
        with tempfile.TemporaryDirectory() as temp_dir:
            fields = Path(temp_dir) / "fields.json"
            fields.write_text('{"Status":"Done"}', encoding="utf-8")
            self.invoke(stub, "item", "edit", "site", "list", "7", "--etag", ETAG, "--fields-file", str(fields))
        method, url, headers, body = stub.requests[0]
        self.assertEqual((method, url), ("PATCH", GRAPH_ROOT + "/sites/site/lists/list/items/7/fields"))
        self.assertEqual(headers["If-match"], ETAG)
        self.assertEqual(json.loads(body), {"Status": "Done"})

    def test_download_drops_bearer_and_never_overwrites(self):
        target = "https://example.sharepoint.com/preauthorized?proof=secret"
        headers = Message()
        headers["Location"] = target
        redirect = HTTPError(FILE + "/content", 302, "Found", headers, io.BytesIO())
        content = io.BytesIO(b"\x00binary")
        content.headers = {"Content-Length": "7"}
        stub = GraphStub(redirect, content)
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "file.bin"
            arguments = ("file", "download", "drive", "item", "--output", str(path))
            self.assertEqual(self.invoke(stub, *arguments), {"output": str(path), "bytes": 7})
            self.assertEqual(path.read_bytes(), b"\x00binary")
            with self.assertRaisesRegex(SharePointError, "does not exist"):
                self.invoke(stub, *arguments)
        self.assertEqual(stub.requests[0][2]["Authorization"], "Bearer mock-delegated-token")
        self.assertEqual(stub.requests[1], ("GET", target, {}, None))

    def test_file_replacement_preserves_binary_bytes_and_hides_download_url(self):
        stub = GraphStub({"eTag": ETAG, "file": {}},
                         {"id": "item", "@microsoft.graph.downloadUrl": "https://example.com/secret"})
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "updated.bin"
            path.write_bytes(b"\xff\x00")
            result = self.invoke(stub, "file", "replace", "drive", "item", "--etag", ETAG, "--source", str(path))
        method, url, headers, body = stub.requests[1]
        self.assertEqual((method, url, body), ("PUT", FILE + "/content", b"\xff\x00"))
        self.assertEqual((headers["If-match"], headers["Content-length"]), (ETAG, "2"))
        self.assertEqual(result, {"id": "item"})


if __name__ == "__main__":
    unittest.main()
