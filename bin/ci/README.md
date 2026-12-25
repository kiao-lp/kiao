---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Verify a published revision

Run [Verify published KIAO](../../.github/workflows/verify.yml) from the Actions tab.
Select `main` and pass its full commit ID as `public_sha`. A different ref or revision
skips the jobs. The workflow has read-only repository access and requires no secrets.
It runs only on explicit dispatch.

The [runner](verify.py) records each command's exit status and continues after an
individual failure. Independent Ubuntu jobs retain their reports for one day.

| Artifact | Scope | Additional files |
| --- | --- | --- |
| `kiao-metrics` | [Go and Vitest coverage, Playwright with the temporary board store, dependency checks](../architecture/README.md) | `report.json` and `plan.md` |
| `kiao-build` | Architecture and CI tooling, scripts, migrations, resource staging, shared build and three dedicated Chromium runs | None |
| `kiao-security` | [Scanner tests and source checks](../security/README.md) | `security.json` |

The `metrics` job allows **3 h** for Playwright and **3 h 05 min** for its
wrapper. GitHub Actions allows **3 h 45 min** for the whole job, including setup,
standalone tests and report publication.

## Find the result of an optional test

1. **Match the run.** Open `checks.json` in both `kiao-metrics` and `kiao-build`.
   Match `public_sha`, `run_id` and `attempt` and check each group's command exit codes.
   Compare `sha256sum report.json` to `report_sha256` in the metrics manifest and
   `revision.git` in the report to the commit. A failed import can leave only
   the standalone measurement from that run.
2. **Find the original case** under `report.json → testCoverage.suites`.
   For `operation/worker`, `successes` records Go pass events by package and full
   test name. For `e2e/playwright`, check `selected`, `notSelected` and `flaky`.
   Both suites retain `omissions`, `failures` and `interrupted`.
3. **Check the matching execution** in the table below. The [build collector](browser-results.cjs)
   saves each Chromium case's file, line, full title and outcome in
   `checks.json → browser → <command> → cases` before the next run replaces the JSON.
   A retry that passed has outcome `flaky`. Require the exact scenario from that revision.

| Case | Execution and evidence |
| --- | --- |
| `TestCodexTaskSessionResumesAfterWorkerRestart` | `metrics` supplies [Codex 0.179.0](native-tools.sh) on the host before Go and reuses it for the browser worker. Look for the parent and three subtests. They use a loopback provider and temporary credentials. |
| `TestSaveSegmentsWithFFmpeg` | `metrics` sets `KIAO_TEST_FFMPEG` to FFmpeg 7.0.2 from the [Linux x86-64 wheel](https://pypi.org/project/imageio-ffmpeg/0.6.0/). The test encodes AV1 and Opus and reads the nine frames back. |
| `TestMuseServeLiveHandshake` | `metrics` puts the [Muse 1.5.5-R11585.1 release binary](https://lookaside.facebook.com/lookaside/muse/download/?channel=muse&version=1.5.5-R11585.1&file=manifest.json) on the Go test path. The local handshake runs with temporary HOME and XDG directories, without login or a model turn. |
| `TestPreparedPublicationAcrossMachines` | The [publication scenario](../../e2e/tests/dashboard/agent-publications.spec.ts) runs the Go case against its temporary agent. Match `e2e/playwright.goTests[]` by scenario, package and test. Require `action: pass` on the final attempt and a successful scenario. |
| Built mindmap, Markdown export and Markdown preview | `build` runs `production-browser` with `E2E_BUILT=1` after the image Dashboard build. |
| PlantUML rendering and SVG export | `build` runs `plantuml` with [the pinned local server](plantuml.sh) and Graphviz. |
| Fixed credentials and last card or channel | `build` runs `empty-profiles` on a fresh stack without container profiles or a board store. |

**Count a case once.** Start from the instrumented inventory. A named alternate
execution can resolve a skip. The Go publication test and the enclosing UI scenario
have separate assertions and results. Never add the build totals to the matched
inventory. A missing, skipped or failed proof leaves the required check unsatisfied.

**Coverage stays independent.** Only the measured Go and V8 profiles contribute
counters. The five build cases supply functional results. Their original skips stay
visible in the [measurement](../architecture/README.md), as do retries, unselected
cases, missing scripts, unmatched counters and unmeasured files.

## Reproduce the native checks

On Linux x86-64 the [installer](native-tools.sh) checks FFmpeg and Muse against pinned
SHA-256 values and checks all three versions. Refresh the hashes from the release links
above when updating a pin. FFmpeg and Muse total about **592 MB** in downloads. Only the
temporary job directory needs the binaries. The manifests and report travel in
the existing archives. No extra job or change to the Playwright budget is required.

```bash
(
  set -eu
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  bash bin/ci/native-tools.sh ffmpeg "$work"
  bash bin/ci/native-tools.sh muse "$work"
  bash bin/ci/native-tools.sh codex "$work"
  export PATH="$work/native:$work/cli/node_modules/.bin:$PATH" KIAO_TEST_FFMPEG="$work/ffmpeg"
  cd operation/worker
  go test -count=1 -v -run '^(TestSaveSegmentsWithFFmpeg|TestMuseServeLiveHandshake|TestCodexTaskSessionResumesAfterWorkerRestart)$' \
    ./internal/files/http ./internal/hybridflow-runner/harnesses/muse ./internal/hybridflow-runner/http
)
```

For the two temporary environments, run the following from the base checkout with
the [browser prerequisites](../architecture/README.md). Preserve
`log/e2e-results.json` after each run if you need both reports.

```bash
env -u KIAO_TEST_CONTAINER_EXEC -u E2E_HYBRIDFLOW_URL -u E2E_HYBRIDFLOW_TOKEN -u E2E_BUILT \
  CI=true E2E_SHARDS=1 e2e/bin/run-tests.sh tests/dashboard/credential-store.spec.ts --grep 'prepares fixed credentials'
E2E_SHARDS=1 npm run coverage:e2e -- tests/dashboard/agent-publications.spec.ts --grep 'runs an unpublished agent'
```

## Inspect a Playwright failure

1. Open **Playwright · first failures** in the `metrics` job summary. The
   [summary](../../e2e/bin/summarise-run.mjs) shows the first failed attempt's
   location, an error excerpt and the outcome of each attempt for up to 15 cases.
   **FLAKY** means a retry passed.
2. Sign in to GitHub and download **kiao-playwright** from the summary or the
   run's artifacts within **one day**. This HTML report includes failed, interrupted and flaky
   tests. The upload runs even when the checks fail. Extract the archive and run
   `npx --no-install playwright show-report /path/to/extracted-report` from
   `e2e/` with its dependencies installed.
3. Open the test's **first run** for the full error and source excerpt. Select
   each **retry** to open its trace, including a successful retry. Keep `data/`
   and `trace/` beside `index.html`. The [configuration](../../e2e/playwright.config.ts)
   records only retries so tracing does not change the timing of the first run.

## Reproduce the instrumented profile and Git cases

From the base checkout with the [browser prerequisites](../architecture/README.md)
and local Docker, use the [fixture builder](fixtures.sh) to supply the same Codex
version to the **worker's model catalogue** and the **profile image**. The worker
only offers Codex when it can find the CLI on its own `PATH`.

```bash
(
  set -eu
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  bash bin/ci/native-tools.sh codex "$work"
  bash bin/ci/fixtures.sh "$work"
  export KIAO_TEST_CODEX_IMAGE="$(cat "$work/image")" KIAO_TEST_CONTAINER_EXEC=1
  export KIAO_TEST_BROKER_IMAGE="$KIAO_TEST_CODEX_IMAGE"
  export PATH="$work/cli/node_modules/.bin:$PATH"
  export E2E_SHARDS=1 E2E_CLAUDE_PERMISSIONS=1 E2E_VIBE=1 PLAYWRIGHT_HTML_ONLY_FAILURES=1
  npm run coverage:e2e -- --hybridflow \
    tests/dashboard/chat-claude-login.spec.ts tests/dashboard/chat-codex-login.spec.ts \
    tests/dashboard/chat-conversations.spec.ts:178 tests/dashboard/chat-conversations.spec.ts:219 \
    tests/dashboard/git-configuration.spec.ts tests/dashboard/git-diff.spec.ts
)
```

This selection keeps the preceding login and Git scenarios in suite order on
one stack. The coverage runner sets `CI=true`, allowing two retries. Check that
the temporary PostgreSQL store reports **ready** and the profile cases ran.
Inspect `log/e2e-summary.txt` and `e2e/playwright-report/` before the next run
replaces them.

The Git case checks alignment at **1280** and **1200** pixels. To exercise
the fallback font on Ubuntu with Ubuntu Mono installed, add the following
inside the subshell before running coverage. Use the same font settings when
opening the report. The trace viewer lays out its snapshots with local fonts,
so check the two vertical positions in the original assertion as well.

```bash
cat > "$work/fonts.conf" <<'EOF'
<fontconfig>
  <include>/etc/fonts/fonts.conf</include>
  <selectfont>
    <rejectfont><glob>/usr/share/fonts/truetype/ubuntu/UbuntuMono*</glob></rejectfont>
  </selectfont>
</fontconfig>
EOF
export FONTCONFIG_FILE="$work/fonts.conf"
fc-match 'Courier New'
```

## Check mindmap clipboard selection across layouts

In the fixture subshell above, replace the coverage command with these two
runs. Each starts a fresh stack with **one Chromium worker**, V8 and Go
coverage, and temporary PostgreSQL. The second keeps the order of cases 9
and 291–299 from the 24 December 2026 inventory.

```bash
maps=tests/dashboard/mindmap-edit
npm run coverage:e2e -- --hybridflow "$maps/mindmap-clipboard.spec.ts"
npm run coverage:e2e -- --hybridflow \
  tests/dashboard/agent-package-recovery.spec.ts tests/dashboard/markdown-word-themes.spec.ts \
  "$maps/mindmap-beside-markdown.spec.ts" "$maps/mindmap-clipboard.spec.ts"
```

**The saved layout determined the result.** The worker shares
`global.toolBars.secondCentralArea` in `dashboard-view-state.json` across pages.
The secondary document belongs to one page. Closing it leaves the area open.
Both files passed when the page closed before the layout save. In the local
replay, calling [`flushViewState`](../../e2e/tests/harness.ts) after “takes the
map back down without touching its file” and keeping that layout reproduced
all three failures with just that one preceding case.

At **1280 × 720**, the primary pane ended at x = 635.5. A capture listener
confirmed that Ctrl+clicks near x = 876 and 891 reached **No secondary document**.
The first difference was the selection **before Ctrl+C or Ctrl+X**.

| Clipboard case | Notes selected before the fix | With the same split after the fix |
| --- | --- | --- |
| Copy both ends of a relation | 1 of 2 | 2 of 2 |
| Exclude orphan relations | 0 of 1 | 1 of 1 |
| Cancel and confirm a cut | 0 of 1 | 1 of 1 |

[`pickOut`](../../e2e/tests/dashboard/mindmap-edit/mindmap-clipboard.spec.ts)
uses a locator click so Playwright scrolls the note into view. It checks that
the named note is selected and in the viewport. All four clipboard cases passed
on the first attempt with the split still open. The
[side map cases](../../e2e/tests/dashboard/mindmap-edit/mindmap-beside-markdown.spec.ts)
also flush pending writes before resetting the shared view after each test.
The two local runs on 25 December passed **4/4 in isolation** and **10/10 in
suite order**, including all six preceding cases, without retries or skips.

## Image checks

The optional `image` group in the runner exercises the local image, a derived image and
worker state. The selected commit supplies all catalogued resources.
It is separate from the public workflow and never pushes an image. See the
[build and image commands](../README.md) for local reproduction.
