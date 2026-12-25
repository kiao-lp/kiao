"""Read a named HTTPS document and convert only its granted contents."""
from html.parser import HTMLParser
import re
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def download(url, limit, mime, *, data=None, headers=None):
    parsed = urlsplit(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username is not None or parsed.fragment:
        raise ValueError("expected a configured HTTPS address")
    with build_opener(ProxyHandler({}), NoRedirect()).open(
        Request(url, headers=headers or {}, data=data), timeout=8
    ) as response:
        if response.headers.get_content_type() not in mime:
            raise ValueError("incorrect document type")
        content = response.read(limit + 1)
    if len(content) > limit:
        raise ValueError("document too large")
    return content


class Markdown(HTMLParser):
    ignored = {"head", "script", "style", "template", "noscript"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.suppressed = 0

    def handle_starttag(self, tag, attrs):
        if tag in self.ignored:
            self.suppressed += 1
        if not self.suppressed:
            if tag in {"p", "div", "article", "section", "br"}:
                self.parts.append("\n\n")
            elif tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
                self.parts.append("\n\n" + "#" * int(tag[1]) + " ")
            elif tag == "li":
                self.parts.append("\n- ")

    def handle_endtag(self, tag):
        if tag in self.ignored and self.suppressed:
            self.suppressed -= 1
        if not self.suppressed and tag in ("p", "h1", "h2", "h3", "h4", "h5", "h6"):
            self.parts.append("\n\n")

    def handle_data(self, data):
        if not self.suppressed:
            self.parts.append(re.sub(r"\s+", " ", data))


def segment(text, config):
    offset, limit = config.get("offset", 0), config.get("limit", 16000)
    if not 0 <= offset <= len(text) or not 1 <= limit <= 16000:
        raise ValueError("invalid segment")
    end = offset + limit
    return {"markdown": text[offset:end], "nextOffset": end if end < len(text) else -1}


def read(config):
    data = download(config["url"], 2 << 20, {"text/html", "text/plain", "text/markdown"})
    text = data.decode(config.get("encoding", "utf-8"))
    if config.get("format", "html") == "html":
        parser = Markdown()
        parser.feed(text)
        parser.close()
        text = re.sub(r"\n{3,}", "\n\n", "".join(parser.parts)).strip()
    return segment(text, config)


def run(action, config, _server):
    if action != "read":
        raise ValueError("unknown action")
    return read(config)
