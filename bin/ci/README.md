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
   The [case catalogue](browser-cases.json) defines the required file and full title
   for each build suite. The runner derives its Playwright selection from this file
   and checks that each required case appears exactly once. A retry that passed has
   outcome `flaky`. Compare file, line and full title across reports of the same revision.

| Case | Execution and evidence |
| --- | --- |
| `TestCodexTaskSessionResumesAfterWorkerRestart` | `metrics` supplies [Codex 0.179.0](native-tools.sh) on the host before Go and reuses it for the browser worker. Look for the parent and three subtests. They use a loopback provider and temporary credentials. |
| `TestSaveSegmentsWithFFmpeg` | `metrics` sets `KIAO_TEST_FFMPEG` to FFmpeg 7.0.2 from the [Linux x86-64 wheel](https://pypi.org/project/imageio-ffmpeg/0.6.0/). The test encodes AV1 and Opus and reads the nine frames back. |
| `TestPreparedPublicationAcrossMachines` | The [publication scenario](../../e2e/tests/dashboard/agent-publications.spec.ts) runs the Go case against its temporary agent. Match `e2e/playwright.goTests[]` by scenario, package and test. Require `action: pass` on the final attempt and a successful scenario. |
| Built mindmap, Markdown export, Markdown preview and Mermaid labels at fractional display scales | `build` runs the four `production-browser` cases with `E2E_BUILT=1` after the image Dashboard build. |
| PlantUML rendering and SVG export | `build` runs `plantuml` with [the pinned local server](plantuml.sh) and Graphviz. |
| Container Codex credential and profile refresh | `build` runs `empty-profiles` on a fresh stack without container profiles or a board store. |

**Count a case once.** Start from the instrumented inventory. A named alternate
execution can resolve a skip. When both runs pass, as for the Mermaid display-scale
case, the scenario contributes one success. The Go publication test and the enclosing
UI scenario have separate assertions and results. A missing, skipped or failed proof
leaves the required check unsatisfied.

**Coverage stays independent.** Only the measured Go and V8 profiles contribute
counters. The build browser suites supply functional results. Their original skips stay
visible in the [measurement](../architecture/README.md), as do retries, unselected
cases, missing scripts, unmatched counters and unmeasured files.

## Reproduce the build browser checks

From the base checkout with the [browser prerequisites](../architecture/README.md),
build the image Dashboard and replay the two selections on temporary stacks.

```bash
bin/nx.sh run dashboard:build:image
CI=true GITHUB_RUN_ID=0 GITHUB_RUN_ATTEMPT=1 \
  python3 -B bin/ci/verify.py build --browser-only production-browser empty-profiles
```

In `dist/nightly/checks.json`, expect exit code `0` for each command, with four
Chromium cases under `production-browser` and one under `empty-profiles`. Add
`plantuml` to the selection to replay that suite with Java and Graphviz installed.
When a scenario title changes, update its entry in the [case catalogue](browser-cases.json)
and rerun the affected suite. Use a complete `build` job when producing a CI artifact.

## Reproduce the native checks

On Linux x86-64 the [installer](native-tools.sh) verifies the FFmpeg download against its
pinned SHA-256 digest and checks both binary versions. The binaries live in the temporary job
directory. The manifests and report are included in the CI archives.

```bash
(
  set -eu
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  bash bin/ci/native-tools.sh ffmpeg "$work"
  bash bin/ci/native-tools.sh codex "$work"
  export PATH="$work/cli/node_modules/.bin:$PATH" KIAO_TEST_FFMPEG="$work/ffmpeg"
  cd operation/worker
  go test -count=1 -v -run '^(TestSaveSegmentsWithFFmpeg|TestCodexTaskSessionResumesAfterWorkerRestart)$' \
    ./internal/files/http ./internal/hybridflow-runner/http
)
```

For the publication test on a temporary stack, run the following from the base
checkout with the [browser prerequisites](../architecture/README.md).

```bash
E2E_SHARDS=1 npm run coverage:e2e -- tests/dashboard/agent-publications.spec.ts --grep 'runs an unpublished agent'
```

## Inspect a Playwright failure

1. Open **Playwright · first failures** in the published `ci-results/architecture/plan.md`
   or the `kiao-metrics` copy of `plan.md`. For each failed, interrupted or recovered
   scenario, read the attempts from left to right, then the first error's location
   and excerpt. For example, `failed → timedOut → passed` means the second retry
   passed. The same data is in `report.json` under the `e2e/playwright` suite's
   `firstFailures`. The [job summary](../../e2e/bin/summarise-run.mjs) shows up to
   15 cases and labels a recovered case **FLAKY**.
2. Sign in to GitHub and download **kiao-playwright** from the summary or the
   run's artifacts within **one day**. This HTML report includes failed, interrupted and flaky
   tests. The upload runs even when the checks fail. Extract the archive and run
   `npx --no-install playwright show-report /path/to/extracted-report` from
   `e2e/` with its dependencies installed.
3. Open the test's **first run** for the full error and source excerpt. Select
   each **retry** to open its trace, including a successful retry. Keep `data/`
   and `trace/` beside `index.html`. The [configuration](../../e2e/playwright.config.ts)
   records only retries so tracing does not change the timing of the first run.

If the first error is only a **test timeout**, open the last unfinished action in
**Test Steps** and check the page snapshot. A retry starts with a fresh browser
but can still see the worker's terminal history and saved view. Compare the run
names and filter state before attributing a retry's locator error to the first run.

## Replay a workflow move

Run the [workflow move](../../e2e/tests/dashboard/hybridflow-workflow-move.spec.ts)
on one Chromium worker with temporary PostgreSQL.

```bash
CI=true E2E_SHARDS=1 npm run coverage:e2e -- --hybridflow tests/dashboard/hybridflow-workflow-move.spec.ts
```

If **the canvas intercepts the folder hover**, check the submenu that contains
the folder. Ant Design measures the transparent popup at full width, scales it
to zero and then opens it. A pointer sent to the measured position during that
transition can close the menu. The scenario waits for full opacity before
hovering the folder and again before clicking the destination.

The confirmation appears after the move and source reload. Check both boards
and the source history with `?archived=1`. Internal routes stay with the workflow,
links across boards are removed and the archived note stays on the source
without a workflow.

To check the published diagnostic offline, run the [controlled retry case](../architecture/coverage/playwright.test.cjs).
It writes a temporary report and plan and checks that later errors leave the
first message intact.

```bash
node --test e2e/bin/summarise-run.test.mjs bin/architecture/coverage/playwright.test.cjs
```

## Replay the guided browser search

Run the [browser sharing scenario](../../e2e/tests/dashboard/chat-browser.spec.ts)
with the controlled Claude protocol from the base checkout.

```bash
CI=true E2E_SHARDS=1 E2E_CLAUDE_PERMISSIONS=1 npm run coverage:e2e -- --hybridflow tests/dashboard/chat-browser.spec.ts
```

If **alpha beta** never appears after **I’m done**, check the first attempt for
Claude exit code 2. The [fixture](../../operation/worker/internal/hybridflow-runner/harnesses/claude/testdata/permissions/browser.cjs)
immediately asks Dashboard for visible controls. The search field can receive
focus while the dialog is transparent, so the scenario waits for full opacity
before confirming.

To check a slow opening, temporarily insert this before **Ctrl+Shift+F**.

```ts
await page.addStyleTag({ content: '[role="dialog"].ant-zoom-appear { animation-delay: 300ms !important; }' });
```

If the failure recurs, record the dialog opacity and whether the observation
includes the **Search** textbox. Check the turn's stderr for `Missing control
Search` before test cleanup deletes the conversation.

## Replay the Hybrid task handoff

An isolated run can miss a focus change during card creation. To match the
nightly order, run the model and quota cases immediately before the
[Hybrid task handoff](../../e2e/tests/dashboard/human-task.spec.ts) on one stack.

```bash
E2E_SHARDS=1 E2E_CLAUDE_PERMISSIONS=1 E2E_VIBE=1 KIAO_TEST_CONTAINER_EXEC=1 \
  npm run coverage:e2e -- --hybridflow tests/dashboard/harness-models.spec.ts:332 \
  tests/dashboard/harness-refresh-times.spec.ts tests/dashboard/human-task.spec.ts:78
```

If the **Hybrid AI/Human task** tooltip times out, check the right panel at the
**Focus** step. The card can appear while the editor still shows **Loading…**.
The test waits for the editor to focus **Flow node title** before focusing the
icon because losing focus cancels the tooltip. After submission, it checks
that the store reports `done` with output `Approved` for the Hybrid task and
`todo` for its successor.

## Replay indexing, terminals, Pi and task editing

With the [browser prerequisites](../architecture/README.md) and Docker, run this
selection from the base checkout. The profile case uses the Alpine image pinned
in [container-profiles.spec.ts](../../e2e/tests/dashboard/container-profiles.spec.ts).
It leaves a terminal in the history, as does the first system script.
The longest session label sets the menu width. At **1280 × 720**, the time in
that label can shift the centre of an option under a chain completion message.
To check the overlap, inspect the element at the click point before closing
the notices. At **1200 × 720**, the notices extend further over the list.

```bash
KIAO_TEST_CONTAINER_EXEC=1 E2E_SHARDS=1 npm run coverage:e2e -- --hybridflow \
  tests/dashboard/board-panel.spec.ts:963 tests/dashboard/chat-standing-instructions.spec.ts \
  tests/dashboard/container-profiles.spec.ts:249 tests/dashboard/disk-follow.spec.ts \
  tests/dashboard/document-index.spec.ts tests/dashboard/hybridflow-system-script.spec.ts:3 \
  tests/dashboard/hybridflow-system-script.spec.ts:200 tests/dashboard/pi-harness.spec.ts \
  tests/dashboard/startup.spec.ts:69 tests/dashboard/task-conversion.spec.ts \
  tests/dashboard/task-output.spec.ts tests/dashboard/task-read-only.spec.ts
```

Check **attempts** in `log/e2e-summary.txt` and **collection gaps** in
`dist/coverage/playwright.json` under `suite.gaps`. The board case waits for
the canvas before going back. The startup case first checks that the requests
run independently, then waits for the Git and Conversations panels selected
by the saved view. The route and document can appear while these modules are
still loading. Check the source bytes and function count if a gap persists.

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
