"""Use named bibliographic sources and pre-approved document copies."""
import json
from pathlib import Path
from subprocess import run as command
from urllib.parse import quote

from document import download


def run(action, config, _server):
    if action == "search":
        sources = config["sources"]
        if not sources or "all" in sources or any("," in source for source in sources):
            raise ValueError("explicit sources are required")
        result = command([config.get("tool", "paper-search"), "search", "--sources", ",".join(sources),
                          "--max-results", str(min(10, config.get("limit", 5))), "--", config["query"]],
                         capture_output=True, check=True, timeout=9)
        report = json.loads(result.stdout)
        if report["errors"] or not set(report["sources_used"]).issubset(sources):
            raise ValueError("search source failed")
        papers = []
        for paper in report["papers"][:100]:
            if paper["source"] not in sources:
                raise ValueError("unexpected search source")
            papers.append({"source": paper["source"], "id": paper["paper_id"], "title": paper["title"],
                           "doi": paper.get("doi") or ""})
        return {"papers": papers}
    if action == "read":
        result = command(["pdftotext", "-layout", str(Path(config["file"]).resolve()), "-"],
                         capture_output=True, check=True, timeout=8)
        return {"text": result.stdout.decode()[:32768]}
    if action == "crossref":
        doi = config["doi"]
        item = json.loads(download("https://api.crossref.org/works/" + quote(doi, safe="/"), 1 << 20,
                                   {"application/json", "application/vnd.crossref-api-message+json"}))["message"]
        if item["DOI"].casefold() != doi.casefold():
            raise ValueError("wrong DOI")
        return {"paper": {"source": "crossref", "id": item["DOI"], "doi": item["DOI"], "title": item["title"][0]}}
    raise ValueError("unknown action")
