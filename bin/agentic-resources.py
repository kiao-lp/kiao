#!/usr/bin/env python3
"""Lock the staged APM sources or deliver one validated repository revision."""
import argparse
from contextlib import contextmanager
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile


def git(root, *args):
    return subprocess.check_output(["git", "-C", root, *args], text=True).strip()


def catalogue(repo, revision, projects):
    names, paths, identities = set(), set(), set()
    resources = []
    for project in projects:
        prefix = project.relative_to(repo)
        data = json.loads(git(repo, "show", f"{revision}:{prefix / 'agentic-resources.json'}"))
        if data.get("schemaVersion") != 2:
            raise ValueError(f"{project}: expected agentic-resources.json schemaVersion 2")
        for item in data["resources"]:
            name, relative = item["name"], item["path"]
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", name) or name in names:
                raise ValueError(f"Invalid or duplicate resource name {name}")
            if not isinstance(relative, str) or any(char in relative for char in "\r\n\x00"):
                raise ValueError(f"{name}: invalid resource path")
            path = Path(relative)
            if (not path.parts or path.is_absolute() or path.as_posix() != relative or "\\" in relative
                    or {"..", ".git", "node_modules", "dist", "apm_modules"}.intersection(path.parts)):
                raise ValueError(f"{name}: invalid resource path {relative}")
            path = prefix / path
            if any(path.is_relative_to(p) or p.is_relative_to(path) for p in paths):
                raise ValueError(f"{name}: overlapping package at {path}")
            if (item["kind"] not in ("agent", "skill", "mcp")
                    or {"remote", "commit", "previousName", "previousRemote"}.intersection(item)):
                raise ValueError(f"{name}: expected a package in the selected repository")
            if item["kind"] == "agent":
                if not item.get("id") or item["id"] in identities:
                    raise ValueError(f"{name}: missing or duplicate agent ID")
                identities.add(item["id"])
            names.add(name)
            paths.add(path)
            resources.append(dict(item, path=path.as_posix()))
    return resources


def export(repo, revision, resources, root):
    # Limit both Git's pathspec interpretation and the files that enter the distribution.
    paths = [r["path"] for r in resources]
    if not paths:
        return
    data = subprocess.check_output(["git", "-C", repo, "--literal-pathspecs", "archive",
                                    "--format=tar", revision, "--", *paths])
    with tarfile.open(fileobj=io.BytesIO(data)) as archive:
        for entry in archive:
            path = Path(entry.name)
            if path.is_absolute() or ".." in path.parts or not (entry.isdir() or entry.isfile()):
                raise ValueError(f"Expected a regular package file at {entry.name}")
            if entry.isfile() and not any(path.is_relative_to(p) for p in paths):
                raise ValueError(f"Unlisted package file {entry.name}")
        archive.extractall(root, filter="data")


def manifest(path):
    from ruamel.yaml import YAML
    return YAML(typ="safe").load(path.read_bytes())


def package_order(root, resources):
    graph = {}
    packages = {root / r["path"]: r for r in resources}
    seen, active, ordered = set(), set(), []

    def visit(path):
        if path in active:
            raise ValueError(f"Circular dependency at {path}")
        if path in seen:
            return
        active.add(path)
        document = manifest(path / "apm.yml")
        if not isinstance(document, dict):
            raise ValueError(f"{path}: expected an APM manifest")
        if path in packages:
            r = packages[path]
            metadata = path / "kiao.build.json"
            if metadata.exists():
                build = json.loads(metadata.read_bytes())
                source = (path / build["source"]).resolve()
                if (source not in packages or
                        hashlib.sha256((source / "package-lock.json").read_bytes()).hexdigest() != build["lockDigest"]):
                    raise ValueError(f"{metadata}: check the build source and lock digest")
            if not re.fullmatch(r"\d+\.\d+\.\d+", str(document.get("version", ""))):
                raise ValueError(f"{path}: missing APM version")
            r["version"] = document["version"]
            if r["kind"] == "agent" and json.loads((path / "agent.json").read_bytes())["id"] != r["id"]:
                raise ValueError(f"{path}: unexpected agent identity")
        for dep in document.get("dependencies", {}).get("apm", []):
            ref = dep.get("path") if isinstance(dep, dict) else dep
            if (not isinstance(ref, str) or not ref or Path(ref).is_absolute() or "\\" in ref or
                    isinstance(dep, dict) and ("git" in dep or "ref" in dep)):
                raise ValueError(f"{path}: expected a relative APM dependency, got {dep}")
            target = (path / ref).resolve()
            owner = next((p for p in packages if target.is_relative_to(p)), None)
            if not owner or not target.is_dir():
                raise ValueError(f"{path}: unavailable package {ref}")
            graph.setdefault(path, {})[target] = dep
            if (target / "apm.yml").is_file():
                visit(target)
            elif not (target / "SKILL.md").is_file():
                raise ValueError(f"{target}: missing package or skill")
        active.remove(path)
        seen.add(path)
        if path in packages and packages[path]["kind"] == "agent":
            ordered.append(packages[path])

    for path in packages:
        visit(path)
    return ordered, graph


def validate_lock(lock):
    document = manifest(lock)
    if not isinstance(document, dict) or "lockfile_version" not in document:
        raise ValueError(f"{lock}: missing lockfile version")
    for dep in document.get("dependencies", []):
        if dep.get("source") != "local" or not dep.get("local_path"):
            raise ValueError(f"{lock}: expected only local dependencies")
        for key in ("local_path", "anchored_local_path"):
            value = dep.get(key, "")
            if Path(value).is_absolute() or "\\" in value:
                raise ValueError(f"{lock}: expected a portable relative APM dependency path")


@contextmanager
def deployment_sources(source, dest, graph):
    # APM 0.39.1 anchors inherited local paths outside the project to the
    # absolute build directory. Give those packages direct, relative names
    # for both lock generation and replay. Keep the exported manifest intact.
    pending = list(graph.get(source, {}))
    seen = set(pending)
    inherited = []
    for parent in pending:
        for target, dep in graph.get(parent, {}).items():
            if target in seen:
                continue
            seen.add(target)
            pending.append(target)
            if not target.is_relative_to(source):
                entry = dict(dep) if isinstance(dep, dict) else {}
                entry["path"] = os.path.relpath(target, source)
                inherited.append(entry)

    path = source / "apm.yml"
    original = path.read_bytes()
    # --root also resolves transitive paths between embedded packages from
    # the deployment. Point at the originals to preserve their lock identity.
    link = dest / ".apm/resources"
    embedded = source / ".apm/resources"
    if embedded.is_dir():
        link.parent.mkdir()
        link.symlink_to(embedded, target_is_directory=True)
    try:
        if inherited:
            document = manifest(path)
            document["dependencies"]["apm"].extend(inherited)
            path.write_text(json.dumps(document))
        yield
    finally:
        if inherited:
            path.write_bytes(original)
        if link.is_symlink():
            link.unlink()


def install(apm, root, resource, refresh, graph):
    source = root / resource["path"]
    lock = source / "apm.lock.yaml"
    # APM 0.39.1 also resolves transitive local paths from the deployment's parent.
    with tempfile.TemporaryDirectory(dir=source.parent) as tmp:
        dest = Path(tmp)
        if not refresh:
            validate_lock(lock)
            shutil.copyfile(lock, dest / lock.name)
        with deployment_sources(source, dest, graph):
            subprocess.run([apm, "install", "--no-frozen" if refresh else "--frozen",
                            "--trust-transitive-mcp", "--root", dest], cwd=source, check=True,
                           env=os.environ | {"GIT_ALLOW_PROTOCOL": "file", "GIT_TERMINAL_PROMPT": "0"})
        if refresh:
            generated = dest / lock.name
            if not generated.exists():
                generated.write_text("lockfile_version: '4'\ndependencies: []\n")
            validate_lock(generated)
            shutil.copyfile(generated, lock)
        else:
            package = root.parent / "packages" / resource["name"] / "deployment"
            shutil.rmtree(dest / ".apm-local", ignore_errors=True)
            shutil.copyfile(lock, dest / lock.name)
            package.parent.mkdir(parents=True)
            dest.rename(package)


def select_apm():
    runtime = Path(__file__).with_name("apm-runtime.py")
    apm = Path(subprocess.check_output([sys.executable, runtime], text=True).strip())
    try:
        import ruamel.yaml
    except ImportError:
        # The selected APM environment includes its YAML parser.
        python = apm.resolve().with_name("python")
        if Path(sys.executable).parent == python.parent:
            raise
        os.execv(python, [str(python), *sys.argv])
    return apm


def stage(args):
    projects = [p.resolve() for p in args.projects]
    repositories = {Path(git(p, "rev-parse", "--show-toplevel")) for p in projects}
    if len(repositories) != 1:
        raise ValueError("All catalogues must belong to the same Git repository")
    repo = repositories.pop()
    refresh = args.command == "lock"
    revision = git(repo, "write-tree") if refresh else git(repo, "rev-parse", "--verify", "HEAD")
    resources = catalogue(repo, revision, projects)
    apm = select_apm() if resources else None
    if not refresh:
        args.destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=None if refresh else args.destination.parent) as work:
        root = Path(work).resolve() / "snapshot" / "sources"
        root.mkdir(parents=True)
        export(repo, revision, resources, root)
        agents, graph = package_order(root, resources)
        for agent in agents:
            install(apm, root, agent, refresh, graph)
        if refresh:
            for r in resources:
                if r["kind"] == "agent":
                    lock = Path(r["path"]) / "apm.lock.yaml"
                    if (repo / lock).resolve() != repo / lock:
                        raise ValueError(f"{lock}: refusing to write through a symlink")
                    shutil.copyfile(root / lock, repo / lock)
            return
        info = {"commit": revision, "publishedAt": git(repo, "show", "-s", "--format=%cI", revision),
                "resources": resources}
        (root.parent / "catalogue.json").write_text(json.dumps(info, indent=2) + "\n")
        root.parent.rename(args.destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="command", required=True)
    for mode in ("lock", "stage"):
        sub = modes.add_parser(mode)
        if mode == "stage":
            sub.add_argument("destination", type=Path)
        sub.add_argument("projects", type=Path, nargs="+")
    try:
        stage(parser.parse_args())
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")
