---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Source security checks

From the root of a published checkout or source archive, run **`python3 -B bin/security`**.
It writes JSON to standard output. It needs no build, npm install, credentials or running
services. The [npm script](../../package.json) and the uncached [Nx target](../../project.json)
call the same command.

| Operation | Command |
| --- | --- |
| Inspect the inventory without running scanners | `python3 -B bin/security --inventory` |
| Check dependencies, Go calls and source files | `npm run --silent security` |
| Use an existing Nx installation | `./bin/nx.sh run kiao:security --outputStyle=static` |
| Check staged changes in a Git checkout | `./bin/security/pre-commit --check` |
| Run the offline regression tests | `python3 -B -m unittest discover -s bin/security -v` |

## Prerequisites

Use Python 3.11+, Go 1.27.5+ and the commands `osv-scanner`, `govulncheck` and `semgrep`
on `PATH`. Git is needed for a development checkout and the tests. The staged secret scan
uses `gitleaks`. On Linux x86-64 the optional [tool installer](install-tools.sh) uses
curl, tar, sha256sum, Go and Python venv to install the tested versions in a directory
you choose. It leaves Git hooks and services untouched.

```bash
tools="$HOME/.cache/kiao-source-tools"
./bin/security/install-tools.sh "$tools"
export PATH="$tools/bin:$tools/venv/bin:$PATH"
python3 -B bin/security
```

OSV downloads public vulnerability databases and matches dependencies locally.
Use `--cached-osv` to reuse downloaded databases without refreshing them.
Go can download missing modules and consults its public vulnerability database.
Semgrep uses only [local rules](rules.yml) with metrics and version checks disabled.
The tests use temporary trees and simulated tools. They also exercise the real Semgrep
and Gitleaks policies when those commands are available.

## Staged changes

The hook measures the **full size of each changed source file in the Git index**. It
warns above **50 KiB (51,200 bytes)** for source files and **90 KiB (92,160 bytes)**
for tests. Size warnings are advisory during a commit and when running `--check`.

The check covers `.go`, `.ts`, `.tsx`, `.js`, `.cjs`, `.py`, `.sh`, `.css`, `.sql`,
`.graphql`, `.html`, `.zsh` and `.ps1`. The test threshold applies to file names
ending in `_test.go`, containing `.test.` or `.spec.`, or starting with `test_`
and ending in `.py`. It also applies to files under a `tests` or `testdata` directory.

## Verify coverage

The [inventory](kiao_security.py) discovers tracked inputs relative to this tree, including
its root. In an archive it walks the source files and skips generated directories.
It checks the following minimum set and picks up additional matching manifests.

| Control | Expected inputs | Evidence of coverage |
| --- | --- | --- |
| OSV-Scanner | Seven npm locks for the Nx workspace, Dashboard, e2e, kiao-style, kiao-worker, kiao-mcp and the Pi installer, plus six Go manifests | `--all-packages` includes clean packages. The scanner must report locked npm versions, including development dependencies. A standard-library-only module needs an extraction record. |
| govulncheck | Launcher, worker, credentialstore, gitidentity, hybridflow-store and agentic-resource-manager | Each `./...` runs inside its module with `GOWORK=off` and `GOFLAGS=-mod=readonly`. Symbol analysis must identify that module in its package roots. |
| Semgrep CE | Go, JavaScript and TypeScript in `operation`, `exchange`, `reference`, `bin/kiao-launcher` and the catalogued MCP sources | The scanned paths must match the file list with no diagnostics. The four rules cover TLS verification, shell commands and browser input. |
| Gitleaks | Staged Git diff only, checked separately | The [hook](pre-commit) redacts matched values. Only rules in `BLOCK` block a commit. A tool failure warns and permits the commit. With `--check`, failure returns 2 and a blocking match returns 1. |

The root [manifest](../../package.json) and [lock](../../package-lock.json) must agree
on all declared development tools, including `nx`, `@nx/js`, `@nx/conformance`, Ajv
and TypeScript. The Pi installer's prefixed lock is presented
to OSV as `package-lock.json` and reported under its original path.

**MCP provenance.** The scanner checks that `reference/kiao-mcp` points to its
[catalogue path](../../agentic-resources.json). It reads the same tracked sources as the
build and records their SHA-256 digest under `inventory.pins`. A broken link or missing
lock leaves the inventory incomplete.

**Read the result.** Exit 0 means the requested checks completed. Read
`checks.*.items` for findings even on success. Exit 1 means coverage failed. Check
`inventory.missing` and `errors` for a missing input (`missing`), an unavailable command
(`unavailable`) or failed or partial analysis (`incomplete`). The manual run still checks
available inputs. Compare `checks.*.targets` with `inventory` before interpreting an empty
list of findings. The inventory-only command reports inputs and omissions, with no scanner verdict.

## Security reviews

- [Remediation of the 31 OSV findings from published revision `f59207e`](reviews/f59207e/README.md)
