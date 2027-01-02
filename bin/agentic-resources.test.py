"""Repository paths, isolation, lock portability and public export."""
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import tempfile
import unittest

script = Path(__file__).with_name("agentic-resources.py").resolve()
resources = runpy.run_path(str(script))


class Repository(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.project = self.root / "base"
        self.agent = self.project / "packages" / "one"
        self.skill = self.project / "packages" / "sheet"
        self.git("init", "-q")
        self.agent.mkdir(parents=True)
        self.skill.mkdir()
        self.items = [
            {"kind": "agent", "name": "reviewer", "path": "packages/one", "id": "a"},
            {"kind": "skill", "name": "guide", "path": "packages/sheet"},
        ]
        (self.root / "unrelated").write_text("outside")
        (self.project / "program.py").write_text("other code")
        (self.agent / "agent.json").write_text('{"id":"a"}')
        (self.agent / "apm.yml").write_text(
            "name: reviewer\nversion: 1.0.0\ntargets: [codex]\ndependencies:\n  apm:\n  - path: ../sheet\n")
        (self.skill / "apm.yml").write_text("name: guide\nversion: 1.0.0\ntargets: [codex]\n")
        (self.skill / "SKILL.md").write_text("---\nname: guide\ndescription: Test guide\n---\nHello\n")
        self.save()

    def git(self, *args):
        return resources["git"](self.root, "-c", "user.name=Test", "-c", "user.email=test@example.com", *args)

    def save(self):
        (self.project / "agentic-resources.json").write_text(json.dumps({"schemaVersion": 2, "resources": self.items}))
        self.git("add", ".")
        self.git("commit", "-qm", "Fixture")

    def catalogue(self):
        return resources["catalogue"](self.root, "HEAD", [self.project])

    def test_committed_packages_exclude_unrelated_files_and_drafts(self):
        (self.skill / "SKILL.md").write_text("draft")
        items = self.catalogue()
        self.assertEqual(items[0]["path"], "base/packages/one")
        out = self.root / "snapshot"
        resources["export"](self.root, "HEAD", items, out)
        self.assertFalse((out / "unrelated").exists())
        self.assertFalse((out / "base/program.py").exists())
        self.assertIn("Hello", (out / items[1]["path"] / "SKILL.md").read_text())
        agents, graph = resources["package_order"](out, items)
        self.assertEqual([items[0]], agents)
        self.assertIn(out / items[1]["path"], graph[out / items[0]["path"]])
        self.assertEqual(["1.0.0", "1.0.0"], [item["version"] for item in items])

    def test_paths_and_names_must_be_unambiguous(self):
        for path in ("", ".", "../other", "/absolute", "a//b", "a/./b", "a\\b", ".git/store",
                     "packages", "packages/one", "packages/one/more"):
            with self.subTest(path=path):
                self.items[1]["path"] = path
                self.save()
                with self.assertRaises(ValueError):
                    self.catalogue()
        for change in ({"name": "reviewer"}, {"kind": "agent", "id": "a"}, {"commit": "a" * 40}):
            self.items[1] = dict(change, path="another")
            self.items[1].setdefault("kind", "skill")
            self.items[1].setdefault("name", "guide")
            self.save()
            with self.assertRaises(ValueError):
                self.catalogue()

    def test_reject_symlinks(self):
        (self.skill / "escape").symlink_to("../../../unrelated")
        self.save()
        with self.assertRaisesRegex(ValueError, "regular"):
            resources["export"](self.root, "HEAD", self.catalogue(), self.root / "out")

    def test_missing_remote_and_cyclic_dependencies_fail(self):
        for dep in ("../missing", "../one", "/absolute", "git: https://example.org/old", "../.."):
            (self.skill / "apm.yml").write_text(f"version: 1.0.0\ndependencies:\n  apm:\n  - {dep}\n")
            with self.assertRaises(ValueError):
                resources["package_order"](self.root, self.catalogue())

    def test_lock_must_not_depend_on_build_directory_or_old_git_commit(self):
        lock = self.agent / "apm.lock.yaml"
        for fields in ("source: git", "source: local, local_path: ../guide, anchored_local_path: /tmp/guide"):
            lock.write_text("lockfile_version: 4\ndependencies:\n- {" + fields + "}\n")
            with self.assertRaises(ValueError):
                resources["validate_lock"](lock)

    def test_frozen_install_survives_standalone_copy_and_rejects_stale_lock(self):
        def run(mode, project, *args):
            return subprocess.run(["python3", script, mode, *args, project], capture_output=True, text=True,
                                  env=os.environ | {"GIT_ALLOW_PROTOCOL": "file", "APM_NO_CACHE": "1"})

        # Both parents inherit the same external package. The agent also
        # has an embedded dependency whose sibling is only transitive.
        (self.agent / "apm.yml").write_text(
            "name: reviewer\nversion: 1.0.0\ntargets: [codex]\ndependencies:\n  apm:\n"
            "  - path: ../left\n  - path: ../right\n  - path: ./.apm/resources/inner\n")
        original = (self.agent / "apm.yml").read_bytes()
        for name in ("left", "right", "inner", "leaf"):
            if name in ("left", "right"):
                path = self.agent.parent / name
                self.items.append({"kind": "skill", "name": name, "path": "packages/" + name})
                dep = "../sheet"
            else:
                path = self.agent / ".apm/resources" / name
                dep = "../leaf" if name == "inner" else None
            (path / ".apm/instructions").mkdir(parents=True)
            (path / "apm.yml").write_text(
                f"name: {name}\nversion: 1.0.0\n" + (f"dependencies:\n  apm:\n    - path: {dep}\n" if dep else ""))
            (path / ".apm/instructions/rule.instructions.md").write_text(
                f"---\napplyTo: '**'\n---\nRule from {name}\n")
        self.save()
        result = run("lock", self.project)
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        self.save()
        out = self.root / "full"
        result = run("stage", self.project, out)
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        self.assertEqual(original, (out / "sources/base/packages/one/apm.yml").read_bytes())
        installed = out / "packages/reviewer/deployment"
        self.assertFalse((installed / ".apm/resources").is_symlink())
        rules = (installed / "apm_modules").rglob("rule.instructions.md")
        self.assertCountEqual([p.read_text().splitlines()[-1] for p in rules],
                              ["Rule from " + name for name in ("left", "right", "inner", "leaf")])
        self.assertEqual(len(list((installed / ".agents/skills").glob("*/SKILL.md"))), 1)
        with tempfile.TemporaryDirectory() as public:
            public = Path(public)
            shutil.copytree(self.project, public, dirs_exist_ok=True)
            self.root, self.project = public, public
            self.git("init", "-q")
            self.save()
            replay = public / "replay"
            result = run("stage", public, replay)
            self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
            relative = "packages/reviewer/deployment"
            def contents(folder):
                return {p.relative_to(folder): p.read_bytes() for p in folder.rglob("*") if p.is_file()}
            self.assertEqual(contents(out / relative), contents(replay / relative))
            shutil.rmtree(replay)
            (public / "packages/sheet/SKILL.md").write_text("stale")
            self.save()
            self.assertNotEqual(run("stage", public, replay).returncode, 0)
            self.assertFalse(replay.exists())


if __name__ == "__main__":
    resources["select_apm"]()
    unittest.main()
