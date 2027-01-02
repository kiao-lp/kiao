import hashlib
import json
import os
from pathlib import Path
import socketserver
import subprocess
import sys
import tempfile
import threading
import unittest

ROOT = Path(__file__).resolve().parents[1]


class CallerTest(unittest.TestCase):
    def test_samples(self):
        samples = json.loads((ROOT / "tests/cases.json").read_text())
        for sample in samples:
            with self.subTest(operation=sample["operation"]), tempfile.TemporaryDirectory() as tmp:
                self.check_case(sample, tmp)

    def check_case(self, sample, tmp):
        target = Path(tmp) / "result"
        path = str(Path(tmp) / "m3.sock")
        calls = []

        class Handler(socketserver.StreamRequestHandler):
            def handle(self):
                request = self.rfile.readline()
                headers = {}
                while line := self.rfile.readline().strip():
                    key, value = line.decode().split(":", 1)
                    headers[key.lower()] = value.strip()
                body = self.rfile.read(int(headers["content-length"]))
                calls.append((request, headers, json.loads(body)))
                request_call = json.loads(body)
                if request_call["resource"] != sample["resource"]:
                    status, media = 403, "application/json"
                    data = b'{"code":"access_denied","status":403}'
                elif "artifact" in sample:
                    status, media = 200, sample["artifact"]["mediaType"]
                    data = (ROOT / sample["artifact"]["file"]).read_bytes()
                else:
                    status, media = 200, "application/json"
                    data = json.dumps(sample["expected"]).encode()
                self.wfile.write(f"HTTP/1.1 {status} Status\r\nContent-Type: {media}\r\n"
                                 f"Content-Length: {len(data)}\r\nConnection: close\r\n\r\n".encode() + data)

        command = [sys.executable, str(ROOT / "scripts/client.py"), sample["operation"]]
        if "artifact" in sample:
            command.extend(["--output", str(target)])
        if sample["parameters"]:
            command.extend(["--parameters", json.dumps(sample["parameters"])])
        with socketserver.UnixStreamServer(path, Handler) as server:
            server.timeout = 3
            thread = threading.Thread(target=lambda: [server.handle_request() for _ in range(2)])
            thread.start()
            try:
                config = dict(env=dict(os.environ, KIAO_CHANNEL_SOCKET=path),
                              capture_output=True, text=True, timeout=8)
                allowed = subprocess.run(command + [json.dumps(sample["resource"])], **config)
                refused = subprocess.run(command + [json.dumps(sample["refused"])], **config)
            finally:
                thread.join(timeout=8)
        self.assertEqual(allowed.returncode, 0, allowed.stderr)
        self.assertEqual(refused.returncode, 1)
        self.assertEqual(json.loads(refused.stderr), {"code": "access_denied", "status": 403})
        if "artifact" in sample:
            self.assertEqual(hashlib.sha256(target.read_bytes()).hexdigest(), sample["resource"]["sha256"])
        else:
            self.assertEqual(json.loads(allowed.stdout), sample["expected"])
        self.assertEqual(len(calls), 2)
        expected = {"integration": sample["integration"], "operation": sample["operation"],
                    "resource": sample["resource"], "parameters": sample["parameters"]}
        for call, resource in zip(calls, (sample["resource"], sample["refused"]), strict=True):
            self.assertEqual(call[0], b"POST /delegate/http HTTP/1.1\r\n")
            self.assertEqual(call[1]["host"], "localhost")
            self.assertNotIn("authorization", call[1])
            self.assertEqual(call[2], dict(expected, resource=resource))


if __name__ == "__main__":
    unittest.main()
