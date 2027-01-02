"""Microsoft Graph transport and worker configuration for SharePoint Online."""

import json
import os
import re
import shutil
from http.client import HTTPException
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


GRAPH_HOST = "graph.microsoft.com"
GRAPH_ROOT = f"https://{GRAPH_HOST}/v1.0"
TOKEN_URL = "https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token"


class SharePointError(Exception):
    def __init__(self, message, **details):
        super().__init__(message)
        self.details = details


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def https_url(value):
    try:
        url = urlsplit(value)
        valid = (url.scheme == "https" and url.hostname and url.username is None
                 and url.port in (None, 443) and not url.fragment)
    except ValueError:
        valid = False
    if not valid:
        raise SharePointError("Expected an HTTPS URL without credentials or a fragment.")
    return url


def read_config():
    root = os.environ.get("KIAO_WORKER_DCMS_ROOT") or os.environ.get("KIAO_WORKER_ROOT_PATH") or "/tmp"
    state = Path(os.environ.get("KIAO_WORKER_STATE_PATH") or Path(root) / ".kiao-config")
    if not state.is_absolute():
        raise SharePointError("Set KIAO_WORKER_STATE_PATH to an absolute directory.")
    try:
        config = json.loads((state / "sharepoint.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise SharePointError("Configure sharepoint.json in the worker state directory. See references/setup.md.") from None
    except (OSError, UnicodeError, ValueError):
        raise SharePointError("Worker sharepoint.json must be a readable UTF-8 JSON object.") from None
    if not isinstance(config, dict) or any(not isinstance(value, str) for value in config.values()):
        raise SharePointError("Worker sharepoint.json must be a JSON object with string values.")
    return config


def response_json(response):
    def public_fields(fields):
        fields.pop("@microsoft.graph.downloadUrl", None)
        return fields

    raw = response.read()
    if not raw:
        return {}
    try:
        result = json.loads(raw, object_hook=public_fields)
    except (UnicodeError, ValueError):
        raise SharePointError("Microsoft returned an invalid JSON response.") from None
    if not isinstance(result, dict):
        raise SharePointError("Microsoft returned an unexpected JSON response.")
    return result


def http_failure(service, error):
    with error:
        try:
            body = json.loads(error.read(65_536))
        except (OSError, HTTPException, UnicodeError, ValueError):
            body = {}
        detail = body.get("error") if isinstance(body, dict) else None
        code = detail.get("code") if isinstance(detail, dict) else detail
        details = {"status": error.code}
        if isinstance(code, str) and re.fullmatch(r"[\w.-]{1,100}", code):
            details["code"] = code
        for header, name in (("Retry-After", "retryAfter"), ("request-id", "requestId")):
            if value := error.headers.get(header):
                details[name] = value
        return SharePointError(f"{service} returned HTTP {error.code}.", **details)


class GraphClient:
    def __init__(self, config, opener=None):
        self.config = config
        self.token = config.get("accessToken", "").strip()
        self.app_only = not self.token
        self.region = config.get("searchRegion", "").strip()
        self.opener = opener if opener is not None else build_opener(NoRedirect())

    def _open(self, request):
        return self.opener.open(request, timeout=60)

    def _json(self, request, service):
        try:
            with self._open(request) as response:
                return response_json(response)
        except HTTPError as error:
            raise http_failure(service, error) from None
        except (OSError, HTTPException, ValueError):
            raise SharePointError(f"Could not complete the request to {service}.") from None

    def _access_token(self):
        if not self.token:
            tenant = self.config.get("tenantId", "").strip()
            if not re.fullmatch(r"[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*", tenant):
                raise SharePointError("Set tenantId to the Microsoft Entra tenant ID or verified domain.")
            client_id = self.config.get("clientId", "").strip()
            client_secret = self.config.get("clientSecret", "")
            if not client_id or not client_secret:
                raise SharePointError("Set clientId and clientSecret in the worker sharepoint.json.")
            form = urlencode({"grant_type": "client_credentials", "client_id": client_id,
                              "client_secret": client_secret, "scope": f"https://{GRAPH_HOST}/.default"})
            request = Request(TOKEN_URL.format(tenant=tenant), data=form.encode("ascii"),
                              headers={"Content-Type": "application/x-www-form-urlencoded"})
            self.token = self._json(request, "Microsoft Entra ID").get("access_token")
        if not isinstance(self.token, str) or not re.fullmatch(r"[\x21-\x7e]+", self.token):
            raise SharePointError("Microsoft Graph requires a valid access token.")
        return self.token

    def _request(self, method, url, *, data=None, headers=None):
        headers = {"Accept": "application/json", **(headers or {})}
        request = Request(url, data=data, method=method, headers=headers)
        request.add_unredirected_header("Authorization", "Bearer " + self._access_token())
        return request

    def json(self, method, path, *, query=None, body=None, etag=None):
        url = GRAPH_ROOT + path
        if query:
            url += "?" + urlencode(query)
        headers = {"If-Match": etag} if etag is not None else {}
        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body, allow_nan=False).encode("utf-8")
        return self._json(self._request(method, url, data=data, headers=headers), "Microsoft Graph")

    def collection(self, path, *, query, cursor, limit):
        if cursor:
            url = https_url(cursor)
            if url.hostname != GRAPH_HOST or unquote(url.path).lower() != unquote("/v1.0" + path).lower():
                raise SharePointError("Use the Microsoft Graph nextCursor from the same list command.")
            data = self._json(self._request("GET", cursor), "Microsoft Graph")
        else:
            if limit is not None:
                query = {**query, "$top": limit}
            data = self.json("GET", path, query=query)
        return {"items": data["value"], "nextCursor": data.get("@odata.nextLink")}

    def download(self, path, destination):
        if os.path.lexists(destination):
            raise SharePointError("Choose an output path that does not exist.")
        temporary = None
        try:
            with NamedTemporaryFile(dir=destination.parent, delete=False) as output:
                temporary = output.name
                with self._download_response(path) as response:
                    shutil.copyfileobj(response, output)
                    length = response.headers.get("Content-Length")
                    if length is not None and output.tell() != int(length):
                        raise SharePointError("Microsoft returned an incomplete download.")
                    size = output.tell()
            os.link(temporary, destination)
        except HTTPError as error:
            raise http_failure("Microsoft Graph download", error) from None
        except (URLError, HTTPException, TimeoutError, ValueError):
            raise SharePointError("Could not complete the Microsoft Graph download.") from None
        finally:
            if temporary is not None:
                Path(temporary).unlink()
        return {"output": str(destination), "bytes": size}

    def _download_response(self, path):
        try:
            request = self._request("GET", GRAPH_ROOT + path + "/content",
                                    headers={"Accept": "application/octet-stream, application/json"})
            return self._open(request)
        except HTTPError as error:
            if error.code != 302 or not error.headers.get("Location"):
                raise
            with error:
                url = error.headers["Location"]
        https_url(url)
        return self._open(Request(url))

    def replace(self, path, source, etag):
        metadata = self.json("GET", path)
        require_current_etag(metadata, etag)
        if "file" not in metadata:
            raise SharePointError("Choose a file ID from a SharePoint document library.")
        with source.open("rb") as file:
            size = os.fstat(file.fileno()).st_size
            if size > 250_000_000:
                raise SharePointError("A single Graph content upload supports up to 250 MB.")
            request = self._request("PUT", GRAPH_ROOT + path + "/content", data=file, headers={
                "Content-Type": "application/octet-stream", "Content-Length": str(size), "If-Match": etag,
            })
            return self._json(request, "Microsoft Graph")


def require_current_etag(metadata, expected):
    current = metadata.get("eTag") or metadata.get("@odata.etag")
    if current != expected:
        raise SharePointError("The ETag changed or is unavailable. Reread the target before editing.", status=412)
