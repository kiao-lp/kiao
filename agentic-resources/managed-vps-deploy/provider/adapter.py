"""Dispatch the operator's named release steps in order."""
import json
import os
from pathlib import Path
import subprocess
import tempfile

ORDER = ("backup", "stage", "install")
STATES = ("saved", "staged", "installed")


def run(action, config, server):
    position = ORDER.index(action)
    state = Path(config["stateFile"])
    version = config["version"]
    artifact = config["artifactSha256"]
    with server.effect_lock:
        previous = json.loads(state.read_text()) if state.exists() else None
        if previous and (previous["version"], previous["artifactSha256"]) != (version, artifact):
            raise ValueError("state file belongs to another release")
        completed = STATES.index(previous["state"]) if previous is not None else -1
        if completed >= position:
            return {"version": version, "state": STATES[position]}
        if completed != position - 1:
            raise ValueError("required previous step has not succeeded")
        subprocess.run(config["argv"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, timeout=config.get("timeout", 9), check=True)
        pending = None
        result = {"version": version, "state": STATES[position]}
        try:
            with tempfile.NamedTemporaryFile(dir=state.parent, mode="w", delete=False) as out:
                pending = Path(out.name)
                json.dump({**result, "artifactSha256": artifact}, out)
                out.flush()
                os.fsync(out.fileno())
            pending.replace(state)
        finally:
            if pending:
                pending.unlink(missing_ok=True)
        return result
