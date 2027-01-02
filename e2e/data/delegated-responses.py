"""TLS Responses fixture for the Dashboard delegated authentication walkthrough."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import ssl
import sys


MODEL = "gpt-5.1-codex"
FIRST_PROMPT = "G1-owner-first"
RESUME_PROMPT = "G1-owner-resume"


class ResponsesHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/v1/responses" or self.headers.get("Authorization") != self.server.authorization:
            self.send_error(403)
            return

        try:
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            prompts = [
                part["text"]
                for item in body["input"] if item.get("role") == "user"
                for part in item["content"] if part.get("type") == "input_text"
            ]
        except (KeyError, TypeError, ValueError):
            self.send_error(400)
            return

        probes = [prompt for prompt in prompts if prompt in (FIRST_PROMPT, RESUME_PROMPT)]
        if (
            body.get("model") != MODEL or body.get("store") is not False or body.get("stream") is not True
            or probes not in ([FIRST_PROMPT], [FIRST_PROMPT, RESUME_PROMPT])
        ):
            self.send_error(400)
            return

        resumed = probes[-1] == RESUME_PROMPT
        phase = "resumed" if resumed else "started"
        print(f"Bearer verified, store=false, {MODEL}, {phase}", flush=True)
        response_id = f"resp_{phase}"
        item = {
            "id": f"msg_{phase}",
            "type": "message",
            "role": "assistant",
            "status": "completed",
            "content": [{"type": "output_text", "text": f"G1 fixture {phase}"}],
        }
        events = [
            {"type": "response.created", "response": {"id": response_id, "status": "in_progress"}},
            {"type": "response.output_item.done", "output_index": 0, "item": item},
            {"type": "response.completed", "response": {"id": response_id, "status": "completed", "output": [item]}},
        ]

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for event in events:
            self.wfile.write(f"data: {json.dumps(event)}\n\n".encode())


if __name__ == "__main__":
    certificate, private_key = sys.argv[1:]
    bearer = os.environ["KIAO_TEST_RESPONSES_BEARER"]
    if not bearer:
        sys.exit("Set KIAO_TEST_RESPONSES_BEARER to a disposable value")

    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(certificate, private_key)
    with ThreadingHTTPServer(("0.0.0.0", 443), ResponsesHandler) as server:
        server.authorization = f"Bearer {bearer}"
        server.socket = context.wrap_socket(server.socket, server_side=True)
        server.serve_forever()
