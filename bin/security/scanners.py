"""Read-only scanner adapters. A finding is data, a failed or partial scan is an error."""

from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile


class Unavailable(OSError):
    pass


class Incomplete(ValueError):
    pass


def finding(identifier, component, target, level, aliases=()):
    return dict(id=identifier, component=component, target=target, level=level,
                cves=sorted({i for i in [identifier, *aliases] if i.startswith("CVE-")}))


def osv_findings(data):
    for source in data["results"] or []:
        target = source["source"]["path"]
        for entry in source["packages"]:
            package = entry["package"]
            for group in entry.get("groups") or []:
                ids = sorted(set(group["ids"] + (group.get("aliases") or [])))
                score = float(group.get("max_severity") or 0)
                level = ("critical" if score >= 9 else "high" if score >= 7
                         else "other" if score else "unknown")
                yield finding(ids[0], package["name"] + "@" + package["version"],
                              target, level, ids)


def verify_osv(data, log, staged):
    """--all-packages also reports clean packages, except for inputs with no scannable versions."""
    if data.get("errors"):
        raise Incomplete("OSV reported errors")
    seen = set()
    for source in data["results"] or []:
        path = Path(source["source"]["path"])
        if path not in staged or path in seen or not source["packages"]:
            raise Incomplete("unexpected, repeated or empty OSV source")
        seen.add(path)
        source["source"]["path"] = staged[path]
        if path.name == "package-lock.json":
            # Include the build toolchain, development dependencies and nested versions.
            packages = json.loads(path.read_bytes())["packages"]
            expected = {(p.get("name") or key.split("node_modules/")[-1], p["version"])
                        for key, p in packages.items()
                        if "node_modules/" in key and not p.get("link") and "version" in p}
            observed = {(p["package"]["name"], p["package"]["version"]) for p in source["packages"]}
            if expected - observed:
                raise Incomplete("OSV missed locked packages in " + staged[path])
    for path in staged.keys() - seen:
        # OSV 2.8 omits stdlib-only modules and dependency-free parent POMs from JSON.
        text = path.read_text()
        empty = ((path.name == "go.mod" and not re.search(r"^\s*require\b", text, re.M))
                 or (path.name == "pom.xml" and "<packaging>pom</packaging>" in text
                     and "<dependency>" not in text))
        if not empty or not re.search(rf"^Scanned {re.escape(str(path))} file and found \d+ packages?$", log, re.M):
            raise Incomplete("OSV missed " + staged[path])


def go_findings(data, target, binary, module=None):
    # govulncheck -json writes a stream of objects, including unrelated module advisories.
    decoder = json.JSONDecoder()
    aliases = {}
    offset = 0
    config = sbom = None
    while offset < len(data):
        if data[offset].isspace():
            offset += 1
            continue
        obj, offset = decoder.raw_decode(data, offset)
        if "error" in obj:
            raise Incomplete("govulncheck reported an error")
        if "config" in obj:
            config = obj["config"]
        if "SBOM" in obj:
            sbom = obj["SBOM"]
        if "osv" in obj:
            advisory = obj["osv"]
            aliases[advisory["id"]] = advisory.get("aliases", [])
        if "finding" in obj:
            entry = obj["finding"]
            frame = entry["trace"][0]
            if frame.get("function"):
                yield finding(entry["osv"], frame["module"] + "@" + frame.get("version", ""),
                              target, "symbol" if binary else "called", aliases.get(entry["osv"], []))
    if config is None:
        raise Incomplete("missing govulncheck configuration")
    if module is not None:
        if (config.get("scan_mode") != "source" or config.get("scan_level") != "symbol"
                or not sbom or not any(r == module or r.startswith(module + "/")
                                       for r in sbom.get("roots", []))):
            raise Incomplete("missing Go source analysis for " + target)


def stage(path, source):
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(source, bytes):
        path.write_bytes(source)
    else:
        shutil.copyfile(source, path)


@dataclass
class Scanners:
    osv_scanner: str | Path = "osv-scanner"
    govulncheck: str | Path = "govulncheck"
    semgrep: str | Path = "semgrep"
    logs: Path | None = None
    refresh: bool = True

    def run(self, name, args, cwd=None, accepted=(0,)):
        env = dict(os.environ, GOFLAGS="-mod=readonly", GOWORK="off",
                   SEMGREP_SEND_METRICS="off", SEMGREP_ENABLE_VERSION_CHECK="0")
        try:
            result = subprocess.run(args, cwd=cwd, env=env, capture_output=True, timeout=900)
        except (FileNotFoundError, PermissionError) as exc:
            raise Unavailable(name) from exc
        if self.logs:
            self.logs.mkdir(parents=True, exist_ok=True)
            (self.logs / (name + ".log")).write_bytes(result.stderr)
        if result.returncode not in accepted:
            raise Incomplete(f"{name} exited {result.returncode}")
        return result.stdout.decode(), result.stderr.decode(errors="replace")

    def osv(self, dependencies):
        if not dependencies:
            raise Incomplete("no dependency inputs")
        with tempfile.TemporaryDirectory() as directory:
            staged = {}
            args = [self.osv_scanner, "scan", "source", "--offline", "--format", "json",
                    "--all-packages"]
            if self.refresh:
                args.append("--download-offline-databases")
            for label, (filename, source) in dependencies.items():
                path = Path(directory).resolve() / str(len(staged)) / filename
                stage(path, source)
                staged[path] = label
                args.extend(("-L", path))
            result, log = self.run("osv", args, cwd=directory, accepted=(0, 1))
            data = json.loads(result)
            verify_osv(data, log, staged)
            return list(osv_findings(data)), json.dumps(data), sorted(dependencies)

    def go(self, name, path, target, binary=False):
        args = [self.govulncheck, "-format", "json"]
        # govulncheck 1.11 detects the standard library before applying -C.
        module = None
        if binary:
            result, _ = self.run(name, [*args, "-mode=binary", path])
        else:
            module = re.search(r"^module\s+(\S+)", (path / "go.mod").read_text(), re.M)[1]
            result, _ = self.run(name, [*args, "./..."], cwd=path)
        return list(go_findings(result, target, binary, module)), result, [str(path) if binary else target]

    def code(self, sources, rules):
        if not sources:
            raise Incomplete("no Semgrep inputs")
        # Explicit files keep the same scope across Git, source archives and bundled sources.
        with tempfile.TemporaryDirectory() as directory:
            for name, source in sources.items():
                stage(Path(directory) / name, source)
            args = [self.semgrep, "scan", "--metrics", "off", "--disable-version-check",
                    "--no-rewrite-rule-ids", "--jobs", "2", "--quiet", "--json",
                    "--no-git-ignore", "--max-target-bytes", "0"]
            for rule in rules:
                args.extend(("--config", rule))
            result, _ = self.run("semgrep", [*args, *sorted(sources)], cwd=directory)
        data = json.loads(result)
        scanned = set(data["paths"]["scanned"])
        if data["errors"] or scanned != sources.keys():
            raise Incomplete(f"Semgrep missed {len(sources.keys() - scanned)} files, "
                             f"{len(data['errors'])} diagnostics")
        items = [finding(r["check_id"], r["path"], str(r["start"]["line"]), "review")
                 for r in data["results"]]
        return items, result, sorted(scanned)
