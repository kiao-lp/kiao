#!/usr/bin/env python3
"""Local stream-json/MSP protocol peers. Their shell children run the M2 client."""
import json
import os
import subprocess
import sys


def emit(record):
    print(json.dumps(record), flush=True)


harness = os.path.basename(sys.argv[0])
for line in sys.stdin:
    frame = json.loads(line)
    if harness == "claude":
        if frame.get("type") == "user":
            subprocess.run(["/bin/sh", "/workspace/out/probe", harness], check=True, stdout=subprocess.DEVNULL)
            emit({"type": "system", "subtype": "init", "session_id": "fixture-session"})
            emit({"type": "system", "subtype": "session_state_changed", "state": "running"})
            emit({"type": "assistant", "message": {"content": [{"type": "text", "text": "verified"}]}})
            emit({"type": "result", "subtype": "success", "is_error": False, "result": "verified"})
            emit({"type": "system", "subtype": "session_state_changed", "state": "idle"})
            break
    elif "id" in frame:
        method, params = frame["method"], frame.get("params", {})
        result = {}
        if method == "initialize":
            result = {"serverInfo": {"name": "local-fixture"}}
        elif method == "session/start":
            result = {"session": {"sessionId": "fixture-session"}, "viewCursor": ""}
        elif method in ("session/setModel", "session/setApprovalMode"):
            result = {"commandId": params["commandId"], "status": "accepted"}
        elif method == "turn/start":
            subprocess.run(["/bin/sh", "/workspace/out/probe", harness], check=True, stdout=subprocess.DEVNULL)
            turn = params["commandId"]
            result = {"commandId": turn, "turnId": turn, "disposition": "started", "startedNewTurn": True, "status": "accepted"}
        emit({"jsonrpc": "2.0", "id": frame["id"], "result": result})
        if method == "turn/start":
            emit({"jsonrpc": "2.0", "method": "item/completed", "params": {"sessionId": "fixture-session", "item": {"kind": "agentMessage", "itemId": "item-1", "turnId": turn, "text": "verified"}}})
            emit({"jsonrpc": "2.0", "method": "turn/completed", "params": {"sessionId": "fixture-session", "turnId": turn, "terminal": "completed"}})
