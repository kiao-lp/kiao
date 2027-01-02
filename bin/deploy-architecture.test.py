"""Exercise the release with real Git repositories and the catalogue's APM."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


BIN = Path(__file__).resolve().parent
AGENT = Path("agentic-resources/agent-kiao-developer")
PRINCIPLES = """---
scope: project
---

# Architecture principles

See the [global constraints](constraints.md).

## Business rules

### P-01 — First title

First principle
continues here.

#### Intent

First reason.

Another reason.

#### Implications

- First implication
  continues here.
- Second implication.

## Tools

Group introduction.

### P-02 — Second title

Second principle.
"""
PRINCIPLE_INSTRUCTIONS = """# Principles

P-01 — First principle
continues here.

First reason.

Another reason.

- First implication
  continues here.
- Second implication.

P-02 — Second principle.
"""
CONSTRAINTS = """---
scope: project
---

# Global constraints

## Distribution

### C-001 — First title

First statement
continues here.

- **details** [Reference](reference.md)

## Component contracts

### C-003 — Second title

Second statement.
- **enforces** [Check](../bin/check.sh)
"""
CONSTRAINT_INSTRUCTIONS = "# Constraints\n\nC-001 — First statement\ncontinues here.\nC-003 — Second statement.\n"
STRUCTURE = "---\nscope: project\n---\n# structure\n"
REGISTERS = {
    "principles": (PRINCIPLES, PRINCIPLE_INSTRUCTIONS),
    "constraints": (CONSTRAINTS, CONSTRAINT_INSTRUCTIONS),
    "structure": (STRUCTURE, STRUCTURE),
}


class ArchitectureRelease(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.repo = self.root / "source"
        self.repo.mkdir()
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "Test")
        self.git("config", "user.email", "test@example.com")
        self.git("init", "--bare", "-q", "-b", "main", "../remote")
        self.git("remote", "add", "origin", "../remote")
        self.env = os.environ.copy()
        self.env.pop("KIAO_AGENTIC_EXTRA_PROJECT", None)

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.repo, text=True).strip()

    def prepare(self, project):
        self.base = self.repo / project
        self.agent = self.base / AGENT
        self.agent.mkdir(parents=True)
        self.script = self.base / "bin/deploy-architecture.sh"
        self.script.parent.mkdir()
        for name in (self.script.name, "agentic-resources.py", "apm-runtime.py"):
            shutil.copy(BIN / name, self.script.parent)
        self.docs = self.base / "architecture"
        self.docs.mkdir()
        for name, (content, _) in REGISTERS.items():
            (self.docs / f"{name}.md").write_text(content, encoding="utf-8")
        data = json.loads((BIN.parent / "agentic-resources.json").read_bytes())
        data["resources"] = [r for r in data["resources"] if r["name"] == AGENT.name]
        (self.base / "agentic-resources.json").write_text(json.dumps(data))
        (self.agent / "agent.json").write_text(json.dumps({"id": data["resources"][0]["id"]}))
        (self.agent / "apm.yml").write_text(f"name: {AGENT.name}\nversion: 1.0.9\ntargets: [claude, codex]\n")
        self.git("add", ".")
        self.git("commit", "-qm", "Fixture")

    def deploy(self, *args, success=True):
        result = subprocess.run([self.script, *args], cwd=self.root, env=self.env, text=True,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        self.assertEqual(result.returncode == 0, success, result.stdout)
        return result.stdout

    def test_release_pushes_only_generated_changes_and_skips_identical_instructions(self):
        self.prepare(".")
        (self.repo / "pending").write_text("unrelated")
        self.git("add", "pending")
        self.deploy()
        head = self.git("rev-parse", "HEAD")
        self.assertEqual(self.git("ls-remote", "origin", "HEAD").split()[0], head)
        self.assertEqual(self.git("diff", "--cached", "--name-only"), "pending")
        snapshot = self.base / "dist/agentic-snapshots" / head
        index = json.loads((snapshot / "catalogue.json").read_bytes())
        self.assertEqual((index["commit"], index["resources"][0]["version"]), (head, "1.0.10"))
        for name, (source, rendered) in REGISTERS.items():
            rule = Path(f".apm/instructions/kiao-{name}.instructions.md")
            expected = rendered.encode("utf-8")
            self.assertEqual((self.agent / rule).read_bytes(), expected)
            self.assertEqual((snapshot / "sources" / AGENT / rule).read_bytes(), expected)
            self.assertEqual((self.docs / f"{name}.md").read_bytes(), source.encode("utf-8"))
        revised = PRINCIPLES.replace("First title", "New title").replace("#### Intent", "#### Purpose")
        (self.docs / "principles.md").write_text(revised, encoding="utf-8")
        constraints = self.docs / "constraints.md"
        revised = CONSTRAINTS.replace("First title", "New title").replace("reference.md", "new-reference.md")
        constraints.write_text(revised, encoding="utf-8")
        self.git("remote", "remove", "origin")
        self.assertIn("up to date", self.deploy())
        self.assertEqual(self.git("rev-parse", "HEAD"), head)

    def test_combined_catalogue_retry_does_not_push_or_bump_twice(self):
        self.prepare("base")
        extra = self.repo / "extra"
        (extra / "skill").mkdir(parents=True)
        (extra / "skill/apm.yml").write_text("name: sample\nversion: 1.0.0\n")
        (extra / "agentic-resources.json").write_text(json.dumps({"schemaVersion": 2, "resources": [
            {"kind": "skill", "name": "sample", "path": "skill"}]}))
        self.env["KIAO_AGENTIC_EXTRA_PROJECT"] = str(extra)
        self.git("add", "extra")
        self.git("commit", "-qm", "Extra catalogue")
        self.deploy("--no-git-push", "--publish-with", "/bin/false", success=False)
        release = self.git("rev-parse", "HEAD")
        publisher = self.root / "publish"
        publisher.write_text('#!/bin/sh\ncp "$1/catalogue.json" published.json\n')
        publisher.chmod(0o755)
        self.deploy("--no-git-push", "--retry", "--publish-with", publisher)
        self.assertEqual(self.git("rev-parse", "HEAD"), release)
        published = json.loads((self.repo / "published.json").read_bytes())
        self.assertEqual([r["name"] for r in published["resources"]], [AGENT.name, "sample"])
        self.assertEqual(published["commit"], release)
        revised = CONSTRAINTS.replace("Second statement.", "Revised statement.")
        (self.docs / "constraints.md").write_text(revised, encoding="utf-8")
        self.deploy("--no-git-push", "--publish-with", publisher)
        self.assertIn("version: 1.0.11", (self.agent / "apm.yml").read_text())
        self.assertEqual(self.git("ls-remote", "origin"), "")

    def test_incomplete_inputs_or_failed_apm_leave_the_branch_untouched(self):
        self.prepare(".")
        before = self.git("rev-parse", "HEAD")
        (self.docs / "structure.md").unlink()
        self.assertIn("structure.md", self.deploy(success=False))
        self.git("restore", "architecture/structure.md")
        incomplete = PRINCIPLES.replace("First principle\ncontinues here.\n", "")
        (self.docs / "principles.md").write_text(incomplete, encoding="utf-8")
        self.assertIn("Missing statement for P-01", self.deploy(success=False))
        self.git("restore", "architecture/principles.md")
        incomplete = CONSTRAINTS.replace("First statement\ncontinues here.\n", "")
        (self.docs / "constraints.md").write_text(incomplete, encoding="utf-8")
        self.assertIn("Missing statement for C-001", self.deploy(success=False))
        self.git("restore", "architecture/constraints.md")
        self.env["KIAO_APM_BINARY"] = "/bin/false"
        self.assertIn("KIAO_APM_BINARY", self.deploy(success=False))
        self.assertEqual(self.git("status", "--porcelain"), "")
        self.assertEqual(self.git("rev-parse", "HEAD"), before)
        self.assertEqual(self.git("ls-remote", "origin"), "")
        self.assertEqual(len(self.git("worktree", "list").splitlines()), 1)


if __name__ == "__main__":
    unittest.main()
