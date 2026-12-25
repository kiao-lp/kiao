#!/usr/bin/env python3
"""Call one operation through the private M3 socket."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import shutil
import socket
import sys
import tempfile


class ExecutionConnection(http.client.HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(os.environ["KIAO_CHANNEL_SOCKET"])


def object_arg(raw):
    try:
        value = json.loads(raw)
    except ValueError as error:
        raise argparse.ArgumentTypeError(str(error)) from error
    if not isinstance(value, dict):
        raise argparse.ArgumentTypeError("expected a JSON object")
    return value


def save_artifact(response, output, resource, policy):
    if response.getheader("Content-Type") != policy["mediaType"]:
        raise ValueError("unexpected artifact media type")
    digest_key = policy["sha256FromResource"].lstrip("/")
    output = Path(output)
    pending = None
    try:
        with tempfile.NamedTemporaryFile(dir=output.parent, delete=False) as stream:
            pending = Path(stream.name)
            shutil.copyfileobj(response, stream)
        with pending.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        if digest != resource[digest_key] or pending.stat().st_size > policy["maxBytes"]:
            raise ValueError("artifact integrity check failed")
        pending.replace(output)
    finally:
        if pending is not None:
            pending.unlink(missing_ok=True)


def main():
    manifest = json.loads((Path(__file__).resolve().parents[1] / "kiao-broker.json").read_text())
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=manifest["operations"])
    parser.add_argument("resource", type=object_arg)
    parser.add_argument("--parameters", type=object_arg, default={})
    parser.add_argument("--output", help="destination for a verified artifact")
    args = parser.parse_args()
    artifact = manifest["operations"][args.operation].get("artifact")
    if bool(artifact) != bool(args.output):
        parser.error("--output is required for an artifact and is only used for artifacts")

    call = dict(integration=manifest["integration"], operation=args.operation,
                resource=args.resource, parameters=args.parameters)
    client = ExecutionConnection("localhost", timeout=20)
    try:
        client.request("POST", "/delegate/http", body=json.dumps(call),
                       headers={"Content-Type": "application/json"})
        with client.getresponse() as response:
            if response.status >= 300:
                error = json.loads(response.read(4096))
                print(json.dumps(error, ensure_ascii=False), file=sys.stderr)
                return 1
            if artifact:
                save_artifact(response, args.output, args.resource, artifact)
            else:
                print(json.dumps(json.load(response), ensure_ascii=False))
    except (OSError, KeyError, ValueError, http.client.HTTPException) as error:
        print(str(error), file=sys.stderr)
        return 1
    finally:
        client.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
