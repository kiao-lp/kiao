#!/usr/bin/env python3
import argparse
import json
import os
import subprocess

parser = argparse.ArgumentParser(description="Read a task through the execution socket.")
parser.add_argument("resource", choices=["task"])
parser.add_argument("action", choices=["get"])
parser.add_argument("gid")
args = parser.parse_args()
request = {
    "integration": "asana",
    "operation": "asana.task.get",
    "resource": {"type": "task", "gid": args.gid},
    "parameters": {},
}
subprocess.run(
    ["curl", "--disable", "--fail-with-body", "--silent", "--show-error", "--noproxy", "*",
     "--unix-socket", os.environ["KIAO_CHANNEL_SOCKET"], "--json", "@-",
     "http://localhost/delegate/http"],
    input=json.dumps(request).encode(), check=True,
)
