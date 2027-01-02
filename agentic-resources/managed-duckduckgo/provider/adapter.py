"""Search DuckDuckGo HTML and read separately configured result documents."""
from urllib.parse import urlencode, urljoin, urlsplit, parse_qs

from bs4 import BeautifulSoup
from document import download, read


def run(action, config, _server):
    if action == "read":
        return read(config)
    if action != "search":
        raise ValueError("unknown action")
    data = download("https://html.duckduckgo.com/html/", 2 << 20, {"text/html"},
                    data=urlencode({"q": config["query"], "kl": config.get("region", "fr-fr")}).encode(),
                    headers={"User-Agent": "Mozilla/5.0"})
    return {"results": results(data, min(20, config.get("limit", 10)))}


def results(data, limit):
    page = BeautifulSoup(data, "html.parser")
    rows = []
    for hit in page.select(".result"):
        link, snippet = hit.select_one(".result__a"), hit.select_one(".result__snippet")
        if not link or not link.get("href"):
            continue
        url = urlsplit(urljoin("https://duckduckgo.com", link["href"]))
        if url.hostname == "duckduckgo.com" and url.path == "/l/":
            url = urlsplit(parse_qs(url.query).get("uddg", [""])[0])
        if url.scheme != "https" or not url.hostname or url.username is not None:
            continue
        rows.append({"title": link.get_text(" ", strip=True), "url": url.geturl(),
                     "excerpt": snippet.get_text(" ", strip=True) if snippet else ""})
        if len(rows) >= limit:
            break
    return rows
