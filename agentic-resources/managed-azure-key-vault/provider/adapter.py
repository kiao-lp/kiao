"""Read the owner's fixed secret references and prepare a fixed service."""
import os
import re
import subprocess


def run(action, config, server):
    if action != "prepare":
        raise ValueError("unknown action")
    environment = os.environ.copy()
    with server.effect_lock:
        for name, secret in config["references"].items():
            if not re.fullmatch(r"[A-Z][A-Z0-9_]+", name):
                raise ValueError("unexpected service environment name")
            environment[name] = subprocess.run(
                ["az", "keyvault", "secret", "show", "--vault-name", config["vault"],
                 "--name", secret, "--query", "value", "--output", "tsv"],
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True, text=True, timeout=7,
            ).stdout.rstrip("\n")
            if not environment[name] or "\x00" in environment[name]:
                raise ValueError("missing secret")
        subprocess.run(config["argv"], env=environment, stdin=subprocess.DEVNULL,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=7)
    return {"version": config["version"], "state": "prepared"}
