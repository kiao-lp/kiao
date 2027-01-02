#!/usr/bin/env python3
"""Local Claude stream-json peer. Its shell child runs the broker client."""
import json
import subprocess
import sys


def emit(record):
    print(json.dumps(record), flush=True)


for line in sys.stdin:
    frame = json.loads(line)
    if frame.get("type") == "user":
        subprocess.run(["/bin/sh", "/workspace/out/probe", "claude"], check=True, stdout=subprocess.DEVNULL)
        emit({"type": "system", "subtype": "init", "session_id": "fixture-session"})
        emit({"type": "system", "subtype": "session_state_changed", "state": "running"})
        emit({"type": "assistant", "message": {"content": [{"type": "text", "text": "verified"}]}})
        emit({"type": "result", "subtype": "success", "is_error": False, "result": "verified"})
        emit({"type": "system", "subtype": "session_state_changed", "state": "idle"})
        break
