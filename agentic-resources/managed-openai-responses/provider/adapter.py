"""Read the text deltas of a bounded, preconfigured Responses turn."""
import json
import os
from urllib.request import build_opener, ProxyHandler, Request

from document import NoRedirect


def read_events(lines):
    text = []
    total = 0
    event = []
    for raw in lines:
        if not raw.strip() and event:
            data = json.loads(b"\n".join(event))
            event = []
            kind = data.get("type")
            if kind == "response.output_text.delta":
                text.append(data["delta"])
                total += len(data["delta"])
                if total > 32768:
                    raise ValueError("turn is too large")
            elif kind == "response.completed":
                return {"text": "".join(text)}
            elif kind in ("error", "response.failed", "response.incomplete"):
                raise ValueError("turn did not complete")
        if raw.startswith(b"data:"):
            event.append(raw.removeprefix(b"data:").strip())
            if sum(map(len, event)) > 128 << 10:
                raise ValueError("event too large")
    raise ValueError("incomplete event stream")


def run(action, config, _server):
    if action != "stream":
        raise ValueError("unknown action")
    request = Request("https://api.openai.com/v1/responses",
                      headers={"Authorization": "Bearer " + os.environ["OPENAI_API_KEY"],
                               "Content-Type": "application/json", "Accept": "text/event-stream"},
                      data=json.dumps({"model": config["model"], "input": config["input"],
                                       "stream": True, "store": False, "max_output_tokens": 2048}).encode())
    with build_opener(ProxyHandler({}), NoRedirect()).open(request, timeout=8) as response:
        if response.headers.get_content_type() != "text/event-stream":
            raise ValueError("expected an event stream")
        def bounded_lines():
            remaining = 512 << 10
            while remaining > 0 and (line := response.readline(remaining + 1)):
                remaining -= len(line)
                if remaining < 0:
                    raise ValueError("stream too large")
                yield line
        return read_events(bounded_lines())
