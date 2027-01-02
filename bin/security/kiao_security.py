"""Inventory and run source checks from the root of the distribution."""

import argparse
from collections import Counter
from dataclasses import dataclass, field
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess

from scanners import Incomplete, Scanners, Unavailable

HERE = Path(__file__).resolve().parent
BASE_INPUTS = {
    "package-lock.json", "e2e/package-lock.json", "exchange/dashboard/package-lock.json",
    "reference/kiao-style/package-lock.json", "reference/kiao-worker/package-lock.json",
    "operation/worker/internal/toolbox/install/pi/pi-coding-agent-install-package-lock.json",
    "bin/kiao-launcher/go.mod", "operation/worker/go.mod", "operation/hybridflow-store/go.mod",
    "operation/agentic-resource-manager/go.mod", "operation/credentialstore/go.mod",
    "operation/gitidentity/go.mod",
}
CODE = {".go", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts"}
SKIP = {".git", ".nx", "node_modules", "dist", "build", "target", "vendor", "testdata",
        ".dart_tool", ".gradle", "apm_modules", "tmp", "__pycache__"}


def files(root):
    """Git paths are relative to the selected tree, including a lock at its root."""
    if shutil.which("git"):
        result = subprocess.run(["git", "ls-files", "-z", "--", "."], cwd=root,
                                capture_output=True, timeout=30)
        if result.returncode == 0 and result.stdout:
            return [Path(os.fsdecode(p)) for p in result.stdout.split(b"\0") if p]
        if result.returncode and (root / ".git").exists():
            raise Incomplete("cannot read Git inventory")
    # Release archives have no Git metadata.
    paths = []
    for directory, dirs, names in os.walk(root):
        dirs[:] = [d for d in dirs if d not in SKIP]
        if Path(directory) == root and "agentic-resources" in dirs:
            dirs.remove("agentic-resources")
        paths.extend(Path(directory).relative_to(root) / name for name in names)
    return paths


def package_files(root, name, link):
    """Fingerprint exactly the catalogued package files used by the build."""
    entries = json.loads((root / "agentic-resources.json").read_bytes())["resources"]
    entry, = [r for r in entries if r["name"] == name and r["kind"] == "mcp"]
    relative = Path(entry["path"])
    directory = root / relative
    if (not relative.parts or relative.is_absolute() or ".." in relative.parts
            or directory.resolve(strict=True) != directory or (root / link).resolve(strict=True) != directory):
        raise Incomplete("unexpected MCP source layout")
    content = {}
    digest = hashlib.sha256()
    for rel in sorted(files(directory)):
        if SKIP.intersection(rel.parts):
            continue
        path = directory / rel
        if not path.is_file() or path.resolve() != path:
            raise Incomplete("missing package source")
        content[rel.as_posix()] = path
        digest.update(os.fsencode(rel) + b"\0" + hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest(), content


@dataclass
class Inventory:
    # Keys are stable report paths.
    dependencies: dict[str, tuple[str, Path | bytes]] = field(default_factory=dict)
    modules: dict[str, Path] = field(default_factory=dict)
    sources: dict[str, Path | bytes] = field(default_factory=dict)
    groups: dict[str, str] = field(default_factory=dict)
    rules: list[Path] = field(default_factory=lambda: [HERE / "rules.yml"])
    pins: dict[str, str] = field(default_factory=dict)
    manifests: dict[str, Path | bytes] = field(default_factory=dict)
    toolchain: dict[str, str] = field(default_factory=dict)
    missing: dict[str, set[str]] = field(default_factory=dict)

    def miss(self, check, label):
        self.missing.setdefault(check, set()).add(label)

    def tree(self, root, prefix, required, roots, extensions=CODE):
        found = set()
        for rel in sorted(files(root)):
            if rel.parts[0] == "agentic-resources" or SKIP.intersection(rel.parts):
                continue
            path = root / rel
            label = prefix + rel.as_posix()
            dependency = rel.name in ("package-lock.json", "go.mod", "pom.xml", "gradle.lockfile")
            dependency |= rel.name.endswith("-package-lock.json")
            group = next((d for d in roots if rel.is_relative_to(d)), None)
            code = group and rel.suffix in extensions
            if not (dependency or code):
                continue
            if not path.is_file() or not path.resolve().is_relative_to(root):
                self.miss("osv" if dependency else "semgrep", label)
                if rel.name == "go.mod":
                    self.miss("govulncheck", label)
                continue
            if dependency:
                filename = "package-lock.json" if rel.name.endswith("-package-lock.json") else rel.name
                self.dependencies[label] = (filename, path)
                found.add(rel.as_posix())
                if rel.name == "go.mod":
                    self.modules[label] = path.parent
            if code:
                self.sources[label] = path
                self.groups[label] = prefix + group
        for rel in sorted(required - found):
            self.miss("osv", prefix + rel)
            if rel.endswith("go.mod"):
                self.miss("govulncheck", prefix + rel)
        for group in roots:
            if prefix + group not in self.groups.values():
                self.miss("semgrep", prefix + group)

    def mcp_packages(self, root, prefix, name, link):
        self._mcp(root, prefix, name, link)
        try:
            entries = json.loads((root / "agentic-resources.json").read_bytes())["resources"]
            for item in entries:
                if item["kind"] == "mcp" and item["name"] != name:
                    path = Path(item["path"])
                    if path.is_absolute() or ".." in path.parts:
                        raise ValueError("invalid package path")
                    if (root / path / "package-lock.json").is_file():
                        self._mcp(root, prefix, item["name"], item["path"])
        except (OSError, ValueError, KeyError):
            self.miss("osv", prefix + "agentic-resources.json")

    def _mcp(self, root, prefix, name, link):
        label = prefix + link
        try:
            pin, content = package_files(root, name, link)
            self.pins[label] = pin
            if "package.json" in content:
                self.manifests[label + "/package.json"] = content["package.json"]
            lock = label + "/package-lock.json"
            if "package-lock.json" in content:
                self.dependencies[lock] = ("package-lock.json", content["package-lock.json"])
            else:
                self.miss("osv", lock)
            for rel, source in content.items():
                if Path(rel).suffix in CODE:
                    self.sources[label + "/" + rel] = source
                    self.groups[label + "/" + rel] = label
            if label not in self.groups.values():
                self.miss("semgrep", label)
        except (OSError, ValueError, KeyError, subprocess.SubprocessError):
            self.miss("osv", label + "/package-lock.json")
            self.miss("semgrep", label)

    def describe(self):
        return {"osv": sorted(self.dependencies), "govulncheck": sorted(self.modules),
                "semgrep": dict(sorted(Counter(self.groups.values()).items())),
                "pins": self.pins, "toolchain": self.toolchain,
                "missing": {k: sorted(v) for k, v in self.missing.items()}}


def base_inventory(root, prefix=""):
    plan = Inventory()
    plan.tree(root, prefix, BASE_INPUTS, ("operation", "exchange", "reference", "bin/kiao-launcher"))
    plan.mcp_packages(root, prefix, "mcp-kiao", "reference/kiao-mcp")
    label = prefix + "package-lock.json"
    if label in plan.dependencies:
        try:
            tools = json.loads((root / "package.json").read_bytes())["devDependencies"]
            packages = json.loads(plan.dependencies[label][1].read_bytes())["packages"]
            for name in sorted(set(tools) | {"nx", "@nx/js", "@nx/conformance"}):
                if name not in tools or packages.get("node_modules/" + name, {}).get("version") != tools[name]:
                    plan.miss("osv", label + "#" + name)
                else:
                    plan.toolchain[name] = tools[name]
        except (OSError, ValueError, KeyError):
            plan.miss("osv", label)
    return plan


def run_sources(plan, tools, check):
    """The caller owns cadence, evidence retention and reporting."""
    check("osv", tools.osv, plan.dependencies, missing=plan.missing.get("osv"))
    modules = plan.modules.keys() | plan.missing.get("govulncheck", set())
    counts = Counter(Path(label).parent.name for label in modules)
    for target in sorted(modules):
        basename = Path(target).parent.name
        key = basename if counts[basename] == 1 else target.replace("/", "-")
        name = "go-" + key
        if target in plan.modules:
            check(name, tools.go, name, plan.modules[target], target)
        else:
            check(name, None, missing=[target])
    check("semgrep", tools.code, plan.sources, plan.rules, missing=plan.missing.get("semgrep"))


def main(inventory=base_inventory, root=HERE.parents[1], argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inventory", action="store_true", help="list inputs without running scanners")
    parser.add_argument("--cached-osv", action="store_true", help="use existing local OSV databases")
    args = parser.parse_args(argv)
    os.umask(0o077)
    report = {"checks": {}, "errors": {}}

    def check(name, run, *args, missing=None):
        if missing:
            report["errors"][name] = {"status": "missing", "targets": sorted(missing)}
            if run is None:
                return
        try:
            items, _, targets = run(*args)
            report["checks"][name] = {"items": items, "targets": targets}
        except Unavailable:
            report["errors"][name] = {"status": "unavailable"}
        except Exception as exc:
            report["errors"][name] = {"status": "incomplete",
                                      "detail": str(exc) if isinstance(exc, Incomplete) else type(exc).__name__}

    try:
        plan = inventory(root)
        report["inventory"] = plan.describe()
        if args.inventory:
            print(json.dumps(report["inventory"], indent=2))
            return int(bool(plan.missing))
        run_sources(plan, Scanners(refresh=not args.cached_osv), check)
    except Exception as exc:
        report["errors"]["inventory"] = {"status": "incomplete", "detail": type(exc).__name__}
    print(json.dumps(report, indent=2))
    return int(bool(report["errors"]))
