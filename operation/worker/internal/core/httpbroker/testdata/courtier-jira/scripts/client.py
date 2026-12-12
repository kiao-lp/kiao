#!/usr/bin/env python3
import argparse
import json
import os
import subprocess

parser = argparse.ArgumentParser(description="Read a issue through the execution socket.")
parser.add_argument("resource", choices=["issue"])
parser.add_argument("action", choices=["get"])
parser.add_argument("key")
args = parser.parse_args()
request = {
    "integration": "jira",
    "operation": "jira.issue.get",
    "resource": {"type": "issue", "key": args.key},
    "parameters": {},
}
subprocess.run(
    ["curl", "--disable", "--fail-with-body", "--silent", "--show-error", "--noproxy", "*",
     "--unix-socket", os.environ["KIAO_CHANNEL_SOCKET"], "--json", "@-",
     "http://localhost/delegate/http"],
    input=json.dumps(request).encode(), check=True,
)
