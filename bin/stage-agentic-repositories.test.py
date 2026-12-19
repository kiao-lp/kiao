import hashlib
import json
import pathlib
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest

from ruamel.yaml import YAML


SCRIPT = pathlib.Path(__file__).with_name("stage-agentic-repositories.py")
PROJECTION = pathlib.Path(".agents/skills/review/SKILL.md")


def git(path, *args):
    return subprocess.check_output(
        ["git", "-C", str(path), "-c", "user.name=Test", "-c", "user.email=test@localhost", *args],
        text=True,
    ).strip()


def run(*args):
    return subprocess.check_output([sys.executable, str(SCRIPT), *args], text=True)


class RepositoryDeliveryTest(unittest.TestCase):
    def mcp_checkout(self):
        work = tempfile.TemporaryDirectory(prefix="build user's ")
        self.addCleanup(work.cleanup)
        source = pathlib.Path(work.name).resolve()
        repo = source / "agentic-resources/mcp-kiao"
        repo.mkdir(parents=True)
        git(repo, "init", "-q", "-b", "main")
        git(repo, "commit", "--allow-empty", "-qm", "catalogue release")
        wanted = git(repo, "rev-parse", "HEAD")
        (source / "agentic-resources.json").write_text(json.dumps({"resources": [{
            "name": repo.name, "kind": "mcp", "commit": wanted, "remote": str(repo),
        }]}))
        return source, repo, wanted

    def test_failed_build_explains_how_to_use_the_pin_and_return_to_local_work(self):
        source, repo, wanted = self.mcp_checkout()
        git(repo, "commit", "--allow-empty", "-qm", "local work")
        local = git(repo, "rev-parse", "HEAD")
        (source / "reference").mkdir()
        (source / "reference/kiao-mcp").symlink_to("../agentic-resources/mcp-kiao")
        (source / "bin").mkdir()
        for script in (SCRIPT, SCRIPT.with_name("build-all.sh")):
            shutil.copy(script, source / "bin")
        result = subprocess.run(["bash", source / "bin/build-all.sh"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("Shared build failed", result.stderr)
        self.assertIn("kiao executable was not updated", result.stderr)
        self.assertIn(f"{local[:12]} is ahead of catalogue commit {wanted[:12]}", result.stderr)
        self.assertNotIn("clean checkout", result.stderr)
        self.assertNotIn("old APM files", result.stdout)
        self.assertEqual(git(repo, "rev-parse", "HEAD"), local)

        select, resume = [shlex.split(line) for line in result.stderr.splitlines() if line.startswith("  git ")]
        self.assertEqual(select, ["git", "-C", str(repo), "switch", "--no-overwrite-ignore", "--detach", wanted])
        self.assertEqual(resume, ["git", "-C", str(repo), "switch", "--no-overwrite-ignore", "main"])
        subprocess.run(select, check=True, capture_output=True)
        run("restore", source)
        self.assertEqual(git(repo, "rev-parse", "HEAD"), wanted)
        subprocess.run(resume, check=True, capture_output=True)
        self.assertEqual(git(repo, "rev-parse", "HEAD"), local)
        self.assertEqual(git(repo, "branch", "--show-current"), "main")

    def test_restore_identifies_dirty_files_at_or_beyond_the_pin(self):
        source, repo, wanted = self.mcp_checkout()
        draft = repo / "draft.txt"
        draft.write_text("work in progress")
        for ahead in (False, True):
            if ahead:
                git(repo, "commit", "--allow-empty", "-qm", "local work")
            result = subprocess.run([sys.executable, SCRIPT, "restore", source], capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn(wanted[:12], result.stderr)
            self.assertIn("draft.txt", result.stderr)
            self.assertIn("status --short", result.stderr)
            self.assertNotIn("switch", result.stderr)
            self.assertEqual(draft.read_text(), "work in progress")

    def test_seed_moves_checkout_and_preserves_local_dependency(self):
        with tempfile.TemporaryDirectory() as work:
            root = pathlib.Path(work)
            remote = root / "integration"
            remote.mkdir()
            git(remote, "init", "-q", "-b", "main")
            (remote / "SKILL.md").write_text("---\nname: managed-review\n---\n")
            git(remote, "add", "--all")
            git(remote, "commit", "-qm", "publish review skill")
            git(remote, "tag", "v0.2.0")

            source = root / "source"
            source.mkdir()
            (source / "agentic-resources.json").write_text(json.dumps({"resources": [{
                "name": "managed-review", "previousName": "review-old", "kind": "skill",
                "commit": git(remote, "rev-parse", "HEAD"), "remote": str(remote),
            }]}))
            seed = root / "seed"
            run("stage", "--fresh", seed, source)
            dependencies = root / "store/dependencies"
            dependencies.mkdir(parents=True)
            old = dependencies / "review-old"
            new = dependencies / "managed-review"
            git(dependencies, "clone", "-q", str(remote), old)
            (old / "draft.md").write_text("Unpublished notes\n")
            agent = root / "store/agents/agent-review"
            agent.mkdir(parents=True)
            git(agent, "init", "-q", "-b", "main")
            manifest = agent / "apm.yml"
            draft = 'dependencies:\n  apm:\n    - path: ../../dependencies/review-old\n'
            manifest.write_text(draft)
            overrides = agent / ".git/kiao-local-dependencies.json"
            overrides.write_text('["review-old"]')

            preview = run("seed", "--dry-run", seed, dependencies)
            self.assertIn("would move checkout to managed-review", preview)
            self.assertTrue(old.is_dir())
            self.assertEqual(manifest.read_text(), draft)
            self.assertEqual(json.loads(overrides.read_text()), ["review-old"])

            new.mkdir()
            collision = subprocess.run([sys.executable, str(SCRIPT), "seed", seed, dependencies],
                                       capture_output=True, text=True)
            self.assertNotEqual(collision.returncode, 0)
            self.assertIn("already exists", collision.stderr)
            self.assertEqual(manifest.read_text(), draft)
            new.rmdir()

            report = run("seed", seed, dependencies)
            self.assertIn("moving checkout to managed-review", report)
            self.assertFalse(old.exists())
            self.assertEqual((new / "draft.md").read_text(), "Unpublished notes\n")
            self.assertEqual(git(new, "rev-parse", "v0.2.0"), git(remote, "rev-parse", "HEAD"))
            yaml = YAML(typ="safe")
            self.assertEqual(yaml.load(manifest), yaml.load(draft.replace("review-old", "managed-review")))
            self.assertEqual(json.loads(overrides.read_text()), ["managed-review"])
            second = run("seed", seed, dependencies)
            self.assertIn("kept draft", second)
            self.assertNotIn("moving checkout", second)

    def test_reconcile_current_and_legacy_checkouts(self):
        with tempfile.TemporaryDirectory() as work:
            root = pathlib.Path(work)
            source = root / "source"
            repo = source / "agentic-resources/agent-example"
            repo.mkdir(parents=True)
            git(repo, "init", "-q", "-b", "main")
            (repo / "agent.json").write_text('{"id":"stable-id"}\n')
            (repo / "apm.yml").write_text("version: 1.0.0\n")
            (repo / ".gitignore").write_text(f"/{PROJECTION}\n")
            old = b"previous generated copy\n"
            digest = hashlib.sha256(old).hexdigest()
            (repo / "apm.lock.yaml").write_text(
                f"dependencies:\n- deployed_file_hashes:\n    {PROJECTION}: sha256:{digest}\n"
            )
            git(repo, "add", "--all")
            git(repo, "commit", "-qm", "initial publication")
            git(repo, "tag", "v1.0.0")

            (repo / "apm.yml").write_text("version: 1.0.1\n")
            (repo / "apm.lock.yaml").write_text("dependencies: []\n")
            git(repo, "commit", "-qam", "remove dependency")
            ancestor = git(repo, "rev-parse", "HEAD")
            (repo / "apm.yml").write_text("version: 1.0.2\n")
            git(repo, "commit", "-qam", "new publication")
            expected = git(repo, "rev-parse", "HEAD")
            git(repo, "tag", "v1.0.2")
            (source / "agentic-resources.json").write_text(json.dumps({"resources": [{
                "name": repo.name, "kind": "agent", "commit": expected, "remote": str(repo),
            }]}))
            seed = root / "seed"
            run("stage", "--fresh", "--agents", seed, source)
            for directory in ("clean", "draft", "new"):
                destination = root / directory
                target = destination / repo.name
                if directory != "new":
                    destination.mkdir()
                    git(destination, "clone", "-q", str(repo))
                    git(target, "reset", "--hard", ancestor)
                    git(target, "tag", "-d", "v1.0.2")
                    projection = target / PROJECTION
                    projection.parent.mkdir(parents=True)
                    projection.write_bytes(old)
                    if directory == "draft":
                        (target / "apm.yml").write_text("version: 1.0.0\n# my draft\n")
                        git(target, "add", "apm.yml")
                        (target / "apm.yml").write_text("version: 1.0.0\n# my current draft\n")
                        index = (target / ".git/index").read_bytes()
                    output = run("seed", "--agents", "--dry-run", seed, destination)
                    self.assertIn("1 old APM files", output)
                    self.assertEqual(projection.read_bytes(), old)
                    self.assertEqual(git(target, "rev-parse", "HEAD"), ancestor)
                run("seed", "--agents", seed, destination)
                second = run("seed", "--agents", seed, destination)
                wanted = ancestor if directory == "draft" else expected
                self.assertEqual(git(target, "rev-parse", "HEAD"), wanted)
                self.assertIn("0 old APM files", second)
                self.assertFalse((target / PROJECTION).exists())
                archived = list((target / ".git").glob(f"kiao-old-apm-*/{PROJECTION}"))
                if directory == "new":
                    self.assertEqual(archived, [])
                else:
                    self.assertEqual(len(archived), 1)
                    self.assertEqual(archived[0].read_bytes(), old)
                if directory == "draft":
                    self.assertIn("kept draft", second)
                    self.assertEqual((target / ".git/index").read_bytes(), index)
                    self.assertIn("# my current draft", (target / "apm.yml").read_text())
                else:
                    self.assertEqual(git(target, "rev-parse", "v1.0.2"), expected)


if __name__ == "__main__":
    unittest.main()
