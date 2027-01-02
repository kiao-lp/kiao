"""Small stdio server used only by the installed-CLI test."""
import json
import os
import sys

assert os.environ["KIAO_MCP_TURN_TOKEN"] == "test-callback"
for line in sys.stdin:
    request = json.loads(line)
    if "id" not in request:
        continue
    result = {}
    if request["method"] == "initialize":
        result = dict(protocolVersion=request["params"]["protocolVersion"], capabilities={"tools": {}},
                      serverInfo=dict(name="test", version="1"))
    elif request["method"] == "tools/list":
        result = {"tools": [dict(name="test_callback", description="Check the callback binding",
                                 inputSchema=dict(type="object", properties={}))]}
    print(json.dumps(dict(jsonrpc="2.0", id=request["id"], result=result)), flush=True)
