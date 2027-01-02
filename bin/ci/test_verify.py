"""Exercise manifest collection without starting any services."""
import hashlib
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import verify


class ManifestTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.work = Path(work.name)
        self.report = self.work / "results.json"
        self.enterContext(patch.multiple(verify, OUT=self.work, BROWSER_REPORT=self.report,
                                         PROFILE=self.work, MEASURES=self.work))
        self.enterContext(patch.dict(os.environ, GITHUB_RUN_ID="33", GITHUB_RUN_ATTEMPT="1"))
        with patch.object(verify.subprocess, "check_output", return_value="sha"):
            self.job = verify.Checks("build")

    def test_only_a_fresh_report_with_a_final_pass_can_satisfy_the_check(self):
        case = {"projectName": "chromium", "status": "flaky",
                "results": [{"status": "failed"}, {"status": "passed"}]}
        report = {"suites": [{"suites": [{"title": "Group", "specs": [
            {"id": "id", "file": "example.spec.ts", "line": 42, "title": "example", "tests": [case]}]}]}],
            "errors": [], "stats": {"expected": 0, "flaky": 1, "skipped": 0, "unexpected": 0}}

        def collect(name):
            return self.job.run(name, sys.executable, "-c",
                                "import sys; open(sys.argv[1], 'w').write(sys.argv[2])",
                                self.report, json.dumps(report))

        expected = ["example.spec.ts › Group › example"]
        with patch.dict(verify.BUILD_CASES, {"production-browser": expected, "empty-profiles": expected}):
            self.assertTrue(collect("production-browser"))
            self.assertFalse(self.job.run("plantuml", "true"))
            case["results"][-1]["status"] = "skipped"
            case["status"] = "skipped"
            report["stats"].update(flaky=0, skipped=1)
            self.assertFalse(collect("empty-profiles"))
        saved = json.loads((self.work / "checks.json").read_text())
        self.assertEqual(saved["browser"]["production-browser"]["cases"],
                         [{"name": "example.spec.ts:42 › Group › example", "outcome": "flaky"}])
        self.assertEqual(saved["browser"]["empty-profiles"]["cases"][0]["outcome"], "skipped")
        self.assertNotIn("plantuml", saved["browser"])

    def test_passing_results_need_every_required_case_once(self):
        cases = [{"name": name.replace(".spec.ts › ", ".spec.ts:47 › "), "outcome": "passed"}
                 for name in verify.BUILD_CASES["production-browser"]]
        with patch.object(verify.subprocess, "run", return_value=Mock(returncode=0)), \
                patch.object(verify, "browser_results") as browser_results:
            for selected, success in ((cases, True), (cases[1:], False), ([cases[1], *cases[1:]], False)):
                with self.subTest(selected=selected):
                    browser_results.return_value = {"cases": selected, "errors": 0}
                    self.assertEqual(self.job.run("production-browser", "playwright"), success)

    def test_metrics_supplies_local_tools_before_go_and_rejects_old_inputs(self):
        for name in ("coverage.json", "playwright.json", "report.json"):
            (self.work / name).write_text("stale")
        with patch.object(verify.subprocess, "run", return_value=Mock(returncode=1)) as run:
            verify.metrics(self.job.run, self.work)
        commands = [call.args[0] for call in run.call_args_list]
        unit = next(cmd for cmd in commands if cmd[-1] == "metrics")
        browser = next(cmd for cmd in commands if "coverage:e2e" in cmd)
        self.assertIn(f"KIAO_TEST_FFMPEG={self.work}/ffmpeg", unit)
        self.assertIn(f"{self.work}/cli/node_modules/.bin:", unit[1])
        for command in (unit, browser):
            self.assertIn(f"{self.work}/cli/node_modules/.bin:", command[1])
        self.assertFalse(any("--read" in cmd for cmd in commands))
        self.assertEqual(self.job.data["checks"]["combined-metrics"], 1)

    def test_current_profiles_survive_a_suite_failure_and_match_the_manifest(self):
        def run(command, **kwargs):
            if command[-1] == "metrics":
                (self.work / "coverage.json").write_text("standalone")
                return Mock(returncode=1)
            if "coverage:e2e" in command:
                (self.work / "playwright.json").write_text("browser")
            if "--read" in command:
                (self.work / "report.json").write_text("combined")
            if "bin/ci/fixtures.sh" in command:
                (command[-1] / "image").write_text("fixture")
            return Mock(returncode=0)

        with patch.object(verify, "OUT", self.work / "out"), \
                patch.object(verify.subprocess, "check_output", return_value="sha"), \
                patch.object(verify.subprocess, "run", side_effect=run):
            self.assertEqual(verify.main("metrics"), 1)
            saved = json.loads((verify.OUT / "checks.json").read_text())
            self.assertEqual(saved["checks"]["combined-metrics"], 0)
            self.assertEqual(saved["report_sha256"], hashlib.sha256(b"combined").hexdigest())


if __name__ == "__main__":
    unittest.main()
