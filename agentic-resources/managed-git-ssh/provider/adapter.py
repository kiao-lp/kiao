"""Run exact Git SSH operations from the trusted service account."""
import re
from subprocess import run as command
from urllib.parse import urlsplit

SHA = re.compile(r"[0-9a-f]{40}|[0-9a-f]{64}")


def git(*args):
    return command(["git", *args], capture_output=True, text=True, check=True, timeout=9).stdout


def run(action, config, server):
    remote = urlsplit(config["remote"])
    if remote.scheme != "ssh" or not remote.hostname or not remote.path or remote.password is not None:
        raise ValueError("expected configured SSH Git remote")
    if action == "read":
        sha = git("ls-remote", "--exit-code", "--", remote.geturl(), "HEAD").split()[0]
        if not SHA.fullmatch(sha):
            raise ValueError("invalid Git object ID")
        return {"head": sha}
    if action == "write":
        sha, ref, tree = config["commit"], config["ref"], config["checkout"]
        if not SHA.fullmatch(sha) or not ref.startswith(("refs/heads/", "refs/tags/")):
            raise ValueError("publication needs a fixed commit and complete ref")
        git("check-ref-format", ref)
        with server.effect_lock:
            git("-C", tree, "push", "--porcelain", "--", remote.geturl(), f"{sha}:{ref}")
        return {"commit": sha}
    raise ValueError("unknown action")
