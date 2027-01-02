#!/usr/bin/env python3
"""Serve exact, owner-configured routes over HTTPS."""
import argparse
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import ssl
import stat
import threading
from urllib.parse import urlsplit


MAX_JSON = 240 << 10
MAX_ARTIFACT = 256 << 20


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        # Route names can contain publication identifiers. Keep them out of diagnostics.
        pass

    def do_GET(self):
        self.run_route()

    def do_POST(self):
        self.run_route()

    def run_route(self):
        token = self.headers.get("Authorization", "").encode()
        if not hmac.compare_digest(token, self.server.authorization):
            self.fail(403)
            return
        entry = self.server.routes.get(self.command + " " + self.path)
        if entry is None or self.headers.get("Transfer-Encoding") or self.headers.get("Content-Length", "0") != "0":
            self.fail(404)
            return
        if not self.server.slots.acquire(blocking=False):
            self.fail(429)
            return
        try:
            if "artifact" in entry:
                self.artifact(entry)
            else:
                import adapter
                result = adapter.run(entry["action"], entry, self.server)
                data = json.dumps({**result, "id": entry["id"]}, ensure_ascii=False, allow_nan=False).encode()
                if len(data) > MAX_JSON:
                    raise ValueError("oversize result")
                self.start(200, "application/json", len(data))
                self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        except Exception:
            if not getattr(self, "started", False):
                self.fail(502)
        finally:
            self.server.slots.release()

    def artifact(self, entry):
        with open(entry["artifact"], "rb", opener=nonblocking_file) as body:
            source = os.fstat(body.fileno())
            if not stat.S_ISREG(source.st_mode) or source.st_size > MAX_ARTIFACT:
                raise ValueError("invalid artifact")
            self.start(200, entry["mediaType"], source.st_size)
            remaining = source.st_size
            while remaining and (data := body.read(min(remaining, 64 << 10))):
                self.wfile.write(data)
                remaining -= len(data)

    def start(self, status, media, size):
        self.started = True
        self.close_connection = True
        self.send_response(status)
        self.send_header("Content-Type", media)
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def fail(self, status):
        data = b'{"error":"request rejected"}'
        self.start(status, "application/json", len(data))
        self.wfile.write(data)


def nonblocking_file(path, flags):
    return os.open(path, flags | getattr(os, "O_NONBLOCK", 0))


class Server(ThreadingHTTPServer):
    request_queue_size = 16

    def __init__(self, host, port, cert, key, token, routes):
        self.authorization = ("Bearer " + token).encode()
        self.routes = routes
        self.slots = threading.BoundedSemaphore(4)
        self.effect_lock = threading.Lock()
        super().__init__((host, port), Handler)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.load_cert_chain(cert, key)
        self.context = context

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(12)
        return self.context.wrap_socket(connection, server_side=True, do_handshake_on_connect=False), address


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--routes", type=Path, required=True)
    parser.add_argument("--cert", required=True)
    parser.add_argument("--key", required=True)
    parser.add_argument("--token-file", type=Path, required=True)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", default=8443, type=int)
    args = parser.parse_args()
    routes, token = json.loads(args.routes.read_text())["routes"], args.token_file.read_text().strip()
    if not token or any(urlsplit(route.split(" ", 1)[1]).netloc for route in routes):
        parser.error("expected a private token and relative routes")
    with Server(args.host, args.port, args.cert, args.key, token, routes) as server:
        server.serve_forever()


if __name__ == "__main__":
    main()
