"""Exercise the standalone command with isolated inputs and offline scanner doubles."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

import kiao_security as security
from scanners import Incomplete, Scanners, go_findings, osv_findings, verify_osv

HERE = Path(__file__).resolve().parent
MODULES = {"bin/kiao-launcher", "operation/agentic-resource-manager", "operation/credentialstore",
           "operation/gitidentity", "operation/hybridflow-store", "operation/worker"}
LOCKS = {"package-lock.json", "e2e/package-lock.json", "exchange/dashboard/package-lock.json",
         "reference/kiao-style/package-lock.json", "reference/kiao-worker/package-lock.json",
         "operation/worker/internal/toolbox/install/pi/pi-coding-agent-install-package-lock.json",
         "reference/kiao-mcp/package-lock.json"}
EXPECTED = LOCKS | {p + "/go.mod" for p in MODULES}
NX = {"nx": "24.1.1", "@nx/js": "24.1.1", "@nx/conformance": "24.1.1",
      "ajv": "8.20.0", "typescript": "6.0.3"}


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def checkout(root):
    shutil.copytree(HERE, root / "bin/security", ignore=shutil.ignore_patterns("__pycache__"))
    write(root / "agentic-resources.json", json.dumps({"resources": [
        {"kind": "mcp", "name": "mcp-kiao", "path": "agentic-resources/mcp-kiao"}]}))
    write(root / "agentic-resources/mcp-kiao/src/main.ts", "export const pinned = true;")
    (root / "reference").mkdir()
    (root / "reference/kiao-mcp").symlink_to("../agentic-resources/mcp-kiao")
    for rel in LOCKS:
        write(root / rel, '{"packages":{"node_modules/demo":{"version":"1"}}}')
    write(root / "package.json", json.dumps({"devDependencies": NX}))
    write(root / "package-lock.json", json.dumps({"packages": {
        "node_modules/" + k: {"version": v, "dev": True} for k, v in NX.items()}}))
    for module in MODULES:
        write(root / module / "go.mod", f"module example/{Path(module).name}\n")
        write(root / module / "sample.go", "package sample")
    for rel in ("exchange/dashboard/index.ts", "reference/kiao-worker/index.ts",
                "exchange/dashboard/src/agentic-resources/view.tsx"):
        write(root / rel, "export const code = true;")
    write(root / "dist/example/package-lock.json", "generated")
    write(root / "exchange/dashboard/node_modules/pkg/generated.js", "generated")


def fake_tools(directory):
    programs = {
        "osv-scanner": """
assert '--offline' in args and '--all-packages' in args
results = []
for i, arg in enumerate(args):
    if arg != '-L':
        continue
    path = Path(args[i+1])
    assert path.name in ('go.mod', 'package-lock.json', 'gradle.lockfile', 'pom.xml', 'pubspec.lock')
    pkgs = [{'package': {'name': 'demo', 'version': '1'}}]
    if path.name == 'package-lock.json':
        pkgs = [{'package': {'name': key.removeprefix('node_modules/'), 'version': value['version']}}
                for key, value in json.loads(path.read_text())['packages'].items()]
        if len(pkgs) > 1 and fail == 'nx':
            pkgs.pop()
    results.append({'source': {'path': str(path)}, 'packages': pkgs})
if fail == 'osv':
    results.pop()
if fail == 'finding':
    results[0]['packages'][0]['groups'] = [{'ids': ['GHSA-example'], 'max_severity': '9.1'}]
print(json.dumps({'results': results}))
sys.exit(int(fail == 'finding'))
""",
        "govulncheck": """
assert args == ['-format', 'json', './...']
assert os.environ['GOWORK'] == 'off' and os.environ['GOFLAGS'] == '-mod=readonly'
module = Path('go.mod').read_text().split()[1]
print(json.dumps({'config': {'scan_level': 'symbol', 'scan_mode': 'source'}}))
if fail != Path.cwd().name:
    print(json.dumps({'SBOM': {'roots': [module]}}))
""",
        "semgrep": """
assert args[args.index('--metrics')+1] == 'off'
assert '--disable-version-check' in args and '--no-rewrite-rule-ids' in args
rules = [Path(args[i+1]) for i, arg in enumerate(args) if arg == '--config']
assert all(p.is_file() for p in rules)
files = [p.as_posix() for p in sorted(Path('.').rglob('*')) if p.is_file()]
assert all(f in args for f in files)
if fail == 'semgrep':
    files.pop()
print(json.dumps({'paths': {'scanned': files}, 'results': [],
                  'errors': [{'level': 'warn'}] if fail == 'parse' else []}))
""",
    }
    for tool, body in programs.items():
        path = directory / tool
        write(path, f"#!{sys.executable}\nimport json, os, sys\nfrom pathlib import Path\n"
                    "args = sys.argv[1:]\nfail = os.environ.get('FAIL')\n" + body)
        path.chmod(0o755)


class Standalone(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name)
        self.root = self.work / "standalone checkout"
        self.tools = self.work / "tools"
        checkout(self.root)
        fake_tools(self.tools)

    def run_command(self, *options, fail="", status=0):
        env = {"HOME": str(self.work), "PATH": str(self.tools), "FAIL": fail}
        result = subprocess.run([sys.executable, "-B", self.root / "bin/security", *options],
                                cwd=self.work, env=env, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, status, result.stderr + result.stdout[:500])
        return json.loads(result.stdout)

    def test_archive_without_git_or_configuration_and_findings_are_success(self):
        inventory = self.run_command("--inventory")
        self.assertEqual(set(inventory["osv"]), EXPECTED)
        self.assertEqual(set(inventory["govulncheck"]), EXPECTED - LOCKS)
        self.assertEqual(inventory["toolchain"], NX)
        self.assertRegex(inventory["pins"]["reference/kiao-mcp"], r"^[a-f0-9]{64}$")
        report = self.run_command(fail="finding")
        self.assertEqual(report["inventory"], inventory)
        self.assertEqual(report["errors"], {})
        checks = report["checks"]
        self.assertEqual(set(checks["osv"]["targets"]), EXPECTED)
        self.assertEqual(checks["osv"]["items"][0]["level"], "critical")
        self.assertEqual({v["targets"][0] for k, v in checks.items() if k.startswith("go-")},
                         EXPECTED - LOCKS)
        files = checks["semgrep"]["targets"]
        self.assertEqual(len(files), 10)
        self.assertIn("reference/kiao-mcp/src/main.ts", files)
        self.assertIn("exchange/dashboard/src/agentic-resources/view.tsx", files)
        self.assertFalse(any("generated" in f for f in files))

    def test_control_unavailable_is_distinct_from_an_omitted_input(self):
        (self.tools / "semgrep").unlink()
        report = self.run_command(status=1)
        self.assertEqual(report["errors"], {"semgrep": {"status": "unavailable"}})
        self.assertIn("osv", report["checks"])
        (self.root / "package-lock.json").unlink()
        report = self.run_command(status=1)
        self.assertEqual(report["errors"]["osv"]["status"], "missing")
        self.assertEqual(report["inventory"]["missing"]["osv"], ["package-lock.json"])
        self.assertIn("go-worker", report["checks"])

    def test_partial_output_is_never_a_clean_scan(self):
        for fail, name in (("osv", "osv"), ("nx", "osv"), ("semgrep", "semgrep"),
                           ("parse", "semgrep"), ("worker", "go-worker")):
            with self.subTest(fail=fail):
                report = self.run_command(fail=fail, status=1)
                self.assertEqual(set(report["errors"]), {name})
                self.assertEqual(report["errors"][name]["status"], "incomplete")
                self.assertNotIn(name, report["checks"])

    def test_missing_pin_module_or_nx_dependency_fails_inventory(self):
        (self.root / "agentic-resources/mcp-kiao/package-lock.json").unlink()
        (self.root / "operation/gitidentity/go.mod").unlink()
        write(self.root / "package-lock.json", '{"packages": {}}')
        missing = self.run_command("--inventory", status=1)["missing"]
        self.assertIn("reference/kiao-mcp/package-lock.json", missing["osv"])
        self.assertIn("package-lock.json#@nx/conformance", missing["osv"])
        self.assertIn("package-lock.json#typescript", missing["osv"])
        self.assertEqual(missing["govulncheck"], ["operation/gitidentity/go.mod"])

    def test_git_subtree_uses_catalogued_build_sources(self):
        repo = self.root / "agentic-resources/mcp-kiao"
        write(self.work / "outside/package-lock.json", "outside")
        write(self.root / "new/project/package-lock.json", "{}")
        subprocess.run(["git", "init", "-q", self.work], check=True)
        subprocess.run(["git", "-C", self.work, "add", "."], check=True)
        before = security.base_inventory(self.root)
        write(repo / "src/main.ts", "newer")
        write(repo / "src/ignored.ts", "untracked")
        plan = security.base_inventory(self.root)
        self.assertNotEqual(plan.pins, before.pins)
        self.assertEqual(set(plan.dependencies), EXPECTED | {"new/project/package-lock.json"})
        self.assertEqual(plan.sources["reference/kiao-mcp/src/main.ts"].read_text(), "newer")
        self.assertNotIn("reference/kiao-mcp/src/ignored.ts", plan.sources)
        self.assertEqual(plan.missing, {})

    def test_reject_reference_to_another_package(self):
        link = self.root / "reference/kiao-mcp"
        link.unlink()
        link.symlink_to("../exchange/dashboard")
        self.assertIn("reference/kiao-mcp", security.base_inventory(self.root).missing["semgrep"])


class Evidence(unittest.TestCase):
    def test_empty_go_module_requires_positive_extraction_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            mod = Path(tmp) / "go.mod"
            mod.write_text("module sample\ngo 1.27.5\n")
            log = f"Scanned {mod} file and found 1 package"
            verify_osv({"results": None}, log, {mod: "go.mod"})
            with self.assertRaises(Incomplete):
                verify_osv({"results": None}, "", {mod: "go.mod"})
            mod.write_text("module sample\nrequire example.com/lib v1.2.3\n")
            with self.assertRaises(Incomplete):
                verify_osv({"results": None}, log, {mod: "go.mod"})

    def test_go_call_aliases_and_truncation(self):
        messages = [{"config": {}}, {"osv": {"id": "GO-1", "aliases": ["CVE-2026-1234"]}},
                    {"finding": {"osv": "GO-1", "trace": [{"module": "ignored"}]}},
                    {"finding": {"osv": "GO-1", "trace": [{"module": "stdlib", "function": "Read"}]}}]
        stream = "\n".join(json.dumps(item, indent=2) for item in messages)
        called, = go_findings(stream, "worker", False)
        self.assertEqual(called["level"], "called")
        self.assertEqual(called["cves"], ["CVE-2026-1234"])
        for invalid in ("", stream + "{"):
            with self.assertRaises(ValueError):
                list(go_findings(invalid, "worker", False))
        self.assertEqual(list(osv_findings({"results": None})), [])

    @unittest.skipUnless(shutil.which("semgrep"), "optional Semgrep integration")
    def test_common_rules_on_synthetic_sources(self):
        examples = {
            "sample.go": b'package demo\nimport "crypto/tls"\nimport "os/exec"\n'
                         b'func f(s string) *tls.Config { exec.Command("sh", "-c", "demo " + s)\n'
                         b'return &tls.Config{InsecureSkipVerify: true} }',
            "sample.ts": b'const opt = {rejectUnauthorized: false};\n'
                         b'const str = window.location.search; document.body.innerHTML = str;',
        }
        items, _, _ = Scanners().code(examples, [HERE / "rules.yml"])
        self.assertEqual({i["id"] for i in items}, {"go-shell-concatenation", "go-tls-verification-disabled",
                                                  "node-tls-verification-disabled", "browser-executable-input"})

    @unittest.skipUnless(shutil.which("gitleaks"), "optional Gitleaks integration")
    def test_only_staged_high_confidence_secrets_block(self):
        hook = Path(__file__).resolve().with_name("pre-commit")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "example.txt"
            subprocess.run(["git", "init", "-q"], cwd=tmp, check=True)
            staged = ["harmless", "key = gh" + "p_" + "a68PdskjPlgB" * 3,
                      "secret_key = " + "A684gi4Wz8Nlm09" + "W2kXo6uD0ehYC"]
            for i, value in enumerate(staged):
                path.write_text(value + "\n")
                subprocess.run(["git", "add", path.name], cwd=tmp, check=True)
                path.write_text(staged[1 if i == 0 else 0] + "\n")
                result = subprocess.run([hook], cwd=tmp, capture_output=True, text=True)
                self.assertEqual(result.returncode, int(i == 1))
                self.assertNotIn(value.split(" = ")[-1], result.stdout + result.stderr)
                self.assertNotIn("indisponible", result.stderr)

    def test_hook_warns_but_manual_check_reports_unavailability(self):
        with tempfile.TemporaryDirectory() as tmp:
            for options, expected in (([], 0), (["--check"], 2)):
                result = subprocess.run([sys.executable, HERE / "pre-commit", *options],
                                        env={"PATH": tmp}, cwd=tmp, capture_output=True, text=True)
                self.assertEqual(result.returncode, expected)
                self.assertIn("Contrôle de taille indisponible", result.stderr)
                self.assertIn("Gitleaks indisponible", result.stderr)

    def test_size_warnings_use_staged_bytes_and_test_thresholds(self):
        fixtures = {
            "src/large é\nfile.ts": (51_201, 50),
            "src/source.py": (51_200, None),
            "src/module_test.go": (51_201, None),
            "src/module.test.cjs": (51_201, None),
            "src/module.spec.tsx": (92_160, None),
            "bin/test_script.py": (51_201, None),
            "bin/test_script.sh": (51_201, 50),
            "tests/check.sh": (51_201, None),
            "pkg/testdata/query.sql": (92_161, 90),
            "pkg/tests-old/check.go": (51_201, 50),
            "pkg/fixtures.spec.js/check.js": (51_201, 50),
            "tests/ignored.test.md": (92_161, None),
        }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            subprocess.run(["git", "init", "-q"], cwd=root, check=True)
            gitleaks = root / ".git" / "gitleaks"
            write(gitleaks, "#!/bin/sh\nexit 0\n")
            gitleaks.chmod(0o755)
            for name, (size, _) in fixtures.items():
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"\xc3\xa9" * (size // 2) + b"\n" * (size % 2))
            subprocess.run(["git", "add", "--", *fixtures], cwd=root, check=True)
            write(root / "src/large é\nfile.ts", "short\n")
            write(root / "src/source.py", "x" * 60_000)
            env = {**os.environ, "PATH": os.pathsep.join([str(gitleaks.parent), *os.get_exec_path()])}
            result = subprocess.run([HERE / "pre-commit", "--check"], cwd=root, env=env,
                                    capture_output=True, text=True, timeout=30)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertNotIn("indisponible", result.stderr)
            for name, (size, limit) in fixtures.items():
                with self.subTest(name=name):
                    if limit is None:
                        self.assertNotIn(repr(name), result.stderr)
                    else:
                        self.assertIn(f"{name!r} · {size} octets (seuil de {limit} Ko)", result.stderr)


if __name__ == "__main__":
    unittest.main()
