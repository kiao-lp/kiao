"""Run independent checks to completion and retain only the intended reports."""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import Counter
from glob import glob
from pathlib import Path

OUT = Path("dist/nightly")
BUILD_CASES = json.loads(Path(__file__).with_name("browser-cases.json").read_text(encoding="utf-8"))
MEASURES = Path("dist/architecture-with-tests")
PROFILE = Path("dist/coverage")
BROWSER_REPORT = Path("log/e2e-results.json")


def stamp(path):
    if path.is_file():
        stat = path.stat()
        return stat.st_ino, stat.st_mtime_ns


def browser_results(report, previous):
    if not report.is_file() or stamp(report) == previous:
        raise ValueError("No fresh Playwright results")
    return json.loads(subprocess.check_output(["node", "bin/ci/browser-results.cjs", report]))


def browser_selection(cases):
    titles = [name.split(" › ") for name in cases]
    files = [re.escape(f"tests/{file}") + "$" for file in sorted({parts[0] for parts in titles})]
    # Playwright joins the project, spec path and full title with spaces for --grep.
    grep = "|".join(re.escape(" ".join(parts)) for parts in titles)
    return [*files, "--grep", rf"^chromium (?:{grep})(?: @\S+)*$"]


class Checks:
    def __init__(self, group):
        self.data = {
            "group": group,
            "public_sha": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
            "run_id": int(os.environ["GITHUB_RUN_ID"]),
            "attempt": int(os.environ["GITHUB_RUN_ATTEMPT"]),
            "checks": {},
        }
        OUT.mkdir(parents=True, exist_ok=True)
        if group == "metrics":
            for name in ("report.json", "plan.md"):
                (OUT / name).unlink(missing_ok=True)

    def run(self, name, *command, stdout=None, cwd=None, fresh_inputs=None):
        print(f"::group::{name}", flush=True)
        report = BROWSER_REPORT if name in BUILD_CASES else None
        previous = stamp(report) if report else None
        missing = [str(path) for path, old in (fresh_inputs or {}).items() if not path.is_file() or stamp(path) == old]
        if missing:
            print("Missing fresh inputs:", ", ".join(missing), file=sys.stderr)
            status = 1
        else:
            try:
                status = subprocess.run(command, stdout=stdout, cwd=cwd, check=False).returncode
            except OSError as exc:
                print(exc, file=sys.stderr)
                status = 127
        if report:
            try:
                counts = browser_results(report, previous)
                self.data.setdefault("browser", {})[name] = counts
                actual = Counter(re.sub(r"(?<=\.spec\.ts):[1-9][0-9]*(?= › )", "", case["name"], count=1)
                                 for case in counts["cases"])
                expected = Counter(BUILD_CASES[name])
                if actual != expected:
                    print("Unexpected Playwright selection", file=sys.stderr)
                    for case in (expected - actual).elements():
                        print(f"Missing: {case}", file=sys.stderr)
                    for case in (actual - expected).elements():
                        print(f"Unexpected: {case}", file=sys.stderr)
                    status = status or 1
                if (counts["errors"] or
                        any(case["outcome"] not in ("passed", "flaky") for case in counts["cases"])):
                    status = status or 1
            except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as exc:
                print(exc, file=sys.stderr)
                status = status or 1
        print(f"::endgroup::\n{name} exited with {status}", flush=True)
        self.data["checks"][name] = status
        self.save()
        return status == 0

    def save(self):
        (OUT / "checks.json").write_text(json.dumps(self.data, indent=2) + "\n")


def browser(check):
    check("browser-dependencies", "npm", "ci", "--prefix", "e2e")
    check("chromium", "npx", "--no-install", "playwright", "install", "--with-deps",
          "chromium", cwd="e2e")


def metrics(check, work):
    browser(check)
    # Resolve the local reference packages with the same target as the shared build.
    check("dashboard-install", "bin/nx.sh", "run", "dashboard:install", "--outputStyle=static")
    check("vibe", "python3", "-m", "venv", work / "vibe")
    check("vibe-tools", work / "vibe/bin/pip", "install", "mistral-vibe==3.2.3")
    os.environ["PATH"] = f"{work}/vibe/bin:" + os.environ["PATH"]
    for tool in ("codex", "ffmpeg"):
        check(tool, "bash", "bin/ci/native-tools.sh", tool, work)
    if check("docker-fixtures", "bash", "bin/ci/fixtures.sh", work):
        image = (work / "image").read_text().strip()
        os.environ.update(KIAO_TEST_CODEX_IMAGE=image, KIAO_TEST_BROKER_IMAGE=image,
                          KIAO_TEST_CONTAINER_EXEC="1")
    # The same native Codex CLI drives Go's loopback fixture and the browser worker.
    path = f"{work}/cli/node_modules/.bin:{os.environ['PATH']}"
    report = MEASURES / "report.json"
    previous = stamp(report)
    browser_profile = PROFILE / "playwright.json"
    inputs = {file: stamp(file) for file in (PROFILE / "coverage.json", browser_profile)}
    check("unit-coverage-and-conformance", "env", f"PATH={path}",
          f"KIAO_TEST_FFMPEG={work}/ffmpeg", "npm", "run", "metrics")
    os.environ.update(E2E_SHARDS="1", E2E_VIBE="1", E2E_CLAUDE_PERMISSIONS="1",
                      E2E_GLOBAL_TIMEOUT_MS=str(180 * 60_000), E2E_BUDGET_SECONDS=str(185 * 60))
    check("browser-coverage", "env", f"PATH={path}",
          "PLAYWRIGHT_HTML_ONLY_FAILURES=1", "npm", "run", "coverage:e2e", "--", "--hybridflow")
    # Failed suites can still produce usable counters. Never import an earlier run.
    check("combined-metrics", "npm", "run", "metrics", "--", "--read", "--playwright", browser_profile,
          fresh_inputs=inputs)
    if report.is_file() and stamp(report) != previous:
        for name in ("report.json", "plan.md"):
            source = MEASURES / name
            if source.is_file():
                shutil.copyfile(source, OUT / name)


def build(check, work):
    check("architecture-tools", "npm", "run", "test:architecture")
    check("ci-tests", "python3", "-B", "-m", "unittest", "discover", "-b", "-s", "bin/ci")
    check("scripts-and-migrations", "node", "--test", *sorted(glob("bin/*.test.mjs")),
          *sorted(glob("e2e/bin/*.test.mjs")), *sorted(glob("migrations/test/*.test.js")))
    check("agentic-resources", "python3", "-B", "bin/agentic-resources.test.py")
    check("build", "bin/build-all.sh")
    check("dashboard", "bin/nx.sh", "run", "dashboard:build:image", "--excludeTaskDependencies")
    browser(check)
    build_browser(check, work)


def build_browser(check, work, suites=BUILD_CASES):
    os.environ["E2E_SHARDS"] = "1"
    commands = {
        "production-browser": ("e2e", ("E2E_BUILT=1", "bin/run-tests.sh")),
        "plantuml": (None, ("bash", "bin/ci/plantuml.sh", work)),
        "empty-profiles": ("e2e", ("-u", "KIAO_TEST_CONTAINER_EXEC", "-u", "E2E_HYBRIDFLOW_URL",
                                   "-u", "E2E_HYBRIDFLOW_TOKEN", "-u", "E2E_BUILT", "CI=true", "bin/run-tests.sh")),
    }
    for name in suites:
        cwd, command = commands[name]
        check(name, "env", "-u", "E2E_COVERAGE_DIR", *command, *browser_selection(BUILD_CASES[name]), cwd=cwd)


def security(check, work):
    check("scanner-install", "bin/security/install-tools.sh", work)
    os.environ["PATH"] = f"{work}/bin:{work}/venv/bin:" + os.environ["PATH"]
    check("scanner-tests", "python3", "-B", "-m", "unittest", "discover", "-s", "bin/security")
    with (OUT / "security.json").open("wb") as report:
        check("security", "python3", "-B", "bin/security", stdout=report)


def image(check, work):
    check("build", "bin/build-all.sh")
    check("image", "bin/build-kiao-image.sh", "--skip-save")
    check("derived-image", "bin/test-derived-image.sh")
    check("worker-state", "e2e/bin/test-worker-state.sh")


def main(group, browser_only=()):
    suite = Checks(group)
    with tempfile.TemporaryDirectory() as work:
        work = Path(work).resolve()
        if browser_only:
            build_browser(suite.run, work, dict.fromkeys(browser_only))
        else:
            suite.run("dependencies", "npm", "ci", "--no-audit", "--no-fund")
            {"metrics": metrics, "build": build, "security": security, "image": image}[group](suite.run, work)
        if group == "metrics" and (OUT / "report.json").is_file():
            suite.data["report_sha256"] = hashlib.sha256((OUT / "report.json").read_bytes()).hexdigest()
            suite.save()
    return int(any(suite.data["checks"].values()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("group", choices=("metrics", "build", "security", "image"))
    parser.add_argument("--browser-only", nargs="+", choices=BUILD_CASES, help="replay selected build browser suites")
    args = parser.parse_args()
    if args.browser_only and args.group != "build":
        parser.error("--browser-only requires the build group")
    sys.exit(main(args.group, args.browser_only))
