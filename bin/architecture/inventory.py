"""Adapt the security inventory without running scanners or checking out MCP worktrees."""

import json
from pathlib import Path
import shutil
import subprocess
import sys

BASE = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(BASE / "bin/security"))

import kiao_security as security


def export(plan, root, layers, plugins, prerequisites=()):
    # Security scans tracked inputs. Also check newly written sources before git add.
    suffixes = security.CODE | {".java", ".kt", ".dart"}
    git_layers = layers if shutil.which("git") else ()
    for layer in git_layers:
        prefix = layer.relative_to(root).as_posix()
        prefix = "" if prefix == "." else prefix + "/"
        result = subprocess.run(["git", "ls-files", "--others", "--exclude-standard", "-z",
                                 "--", "exchange", "operation", "reference", "bin/kiao-launcher"],
                                cwd=layer, capture_output=True)
        if result.returncode:
            continue  # A release archive was already walked by the inventory.
        for item in result.stdout.decode().split("\0"):
            path = Path(item)
            if not item or security.SKIP.intersection(path.parts):
                continue
            if not (layer / path).is_file() or not (layer / path).resolve().is_relative_to(layer):
                continue
            if path.suffix in suffixes:
                plan.sources[prefix + item] = layer / path
            if path.name == "go.mod":
                plan.modules[prefix + item] = (layer / path).parent

    # Give architecture checks the package files used for the content digest.
    pinned = {}
    for name, source in (plan.sources | plan.manifests).items():
        if any(name.startswith(link + "/") for link in plan.pins):
            pinned[name] = (source if isinstance(source, bytes) else source.read_bytes()).decode()
    print(json.dumps({
        "root": str(root), "layers": [str(p.relative_to(root)) for p in layers],
        "plugins": [str(p.relative_to(root)) for p in plugins],
        "prerequisites": list(prerequisites),
        "sources": sorted(plan.sources), "modules": sorted(plan.modules),
        "pinned": pinned, "pins": plan.pins,
        "missing": sorted(plan.missing.get("semgrep", set()) | plan.missing.get("govulncheck", set())
                          | {link + "/package.json" for link in plan.pins if link + "/package.json" not in pinned}),
    }))


if __name__ == "__main__":
    export(security.base_inventory(BASE), BASE, [BASE], [])
