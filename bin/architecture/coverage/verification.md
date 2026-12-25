---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Test coverage verification

Start with the [measurement commands](../README.md#test-coverage). Before adding a
test, check the file's **contributors**, the suites' **omissions** and the exact
locations returned by `--uncovered`. A missed counter identifies code to inspect.
The test's assertions establish which behaviour it protects.

| What you find | What to investigate first |
| --- | --- |
| A skipped case or a missing prerequisite | **Environment.** Check the fixture below. Rerun the affected suites before attributing missed statements to missing tests. |
| A failed or interrupted suite | **Execution.** Reproduce the reported failure. Its available counters describe only that attempt. |
| A missing profile or incompatible locations | **Instrumentation.** Inspect the contributing runners and file paths. A file with no executable counters has no percentage. |
| A missed location in a measured profile | **Behaviour.** Check for an assertion in a complementary suite, then exercise the uncovered condition or error path. |

## Reproducing the optional cases

Run from the base checkout with Node.js 24.15 or later, Go, Git, Python with venv
and the [catalogued MCP](../../security/README.md#verify-coverage). The
standalone command starts no KIAO service. The [prerequisite checks](prerequisites.cjs)
run only for the selected suites. A test failure remains a failure.

| Cases skipped in the reference run | What makes them executable |
| --- | --- |
| 76 PostgreSQL cases | [Throwaway PostgreSQL](postgres.cjs) uses `postgres:16.16-alpine` with a private data directory. Run `npm run coverage -- --component hybridflow-store`. Without Docker the suite still reports its offline results. |
| 13 worker container cases | Local Linux Docker with the pinned Alpine, Go, Python and Node images. The report lists the exact image references. Load missing images locally. `KIAO_TEST_CONTAINER_EXEC=0` disables automatic execution. |
| 2 additional container cases | Supply the prepared [`KIAO_TEST_CODEX_IMAGE`](../../../operation/worker/docs/playing-board.md#container-execution-and-delegation) and [`KIAO_TEST_BROKER_IMAGE`](../../../operation/worker/docs/http-broker.md) for the respective tests. Both require the native CLI and a qualified local image. |
| 3 Pi cases | A disposable [toolbox install](../../../operation/worker/internal/toolbox/install/pi.go) uses the project's lockfile, the current Node executable and npm's package cache. To reuse a qualified runtime, set `KIAO_PI_TEST_CLI` to its absolute path. |
| 1 Vibe case | The [integration test](../../../operation/worker/internal/hybridflow-runner/harnesses/vibe/integration_test.go) uses temporary account data and a loopback model when both `vibe-acp` and `vibe-app-server` are on PATH. `KIAO_TEST_VIBE=0` disables it. |
| 1 publication after clone | [APM selection](../../apm-runtime.py) uses the catalogue version, installing it in the normal tool cache when needed. The [test](../../../operation/agentic-resource-manager/adapters/filesystem/store_test.go) publishes to temporary local Git repositories. |
| 1 prepared publication across machines | The standalone command clears the service URL and agent ID. Run the [Go case](../../../operation/worker/internal/hybridflow-runner/boards/agent_package_test.go) on the [temporary publication](../../../e2e/tests/dashboard/agent-publications.spec.ts) with the command below. |

The numbers count Go test and subtest names. Compare the names in
`suites[].omissions` because enabling a parent can reveal further subtests.
For every runner that returned test events, `available` counts all reported cases.
It equals `passed` plus `skipped` plus the lengths of `failures` and `interrupted`.
A failed setup can prevent discovery. The total is then unknown.

**Publication across machines.** The temporary resource manager publishes a test
agent to a local Git repository with a skill and a packaged tool. The worker test
downloads that publication into a fresh state directory and checks cache recovery.
The [coverage launcher](browser-run.cjs) enables the check whenever the scenario
is selected. The selected scenario names `TestPreparedPublicationAcrossMachines`
and requires its Go pass event. The standalone worker suite retains its original
skip. To replay the check without recording coverage, run the following.

```sh
cd e2e
E2E_SHARDS=1 CI=true E2E_APM_PUBLICATION=1 bin/run-tests.sh \
  tests/dashboard/agent-publications.spec.ts --grep 'runs an unpublished agent'
```

**Browser scenarios.** The [separate run](../README.md#playwright-coverage) found
418 scenarios in 126 spec files. The following selection uses the
[board status case](../../../e2e/tests/dashboard/board-status.spec.ts),
the [EPUB case](../../../e2e/tests/dashboard/epub-reader.spec.ts),
five [Architecture scenarios](../../../e2e/tests/dashboard/code-adjacent-architecture.spec.ts)
and the publication case above. Reproduce it from the base checkout with a current
standalone measurement.

```sh
npm run coverage:e2e -- --hybridflow tests/dashboard/board-status.spec.ts tests/dashboard/epub-reader.spec.ts \
  tests/dashboard/code-adjacent-architecture.spec.ts tests/dashboard/agent-publications.spec.ts \
  --grep 'changes a board status|architecture evaluations|evaluation controls|reads an EPUB|runs an unpublished agent'
npm run metrics -- --read --playwright dist/coverage/playwright.json
npm run --silent coverage -- --read --playwright dist/coverage/playwright.json \
  --file epub-view/MainView.tsx --uncovered
```

All eight scenarios passed without retries, including the narrow panel with
enlarged text. The other 410 scenarios were outside the selection. In
`dist/coverage/playwright.json`, compare `suite.selected` and `suite.notSelected`
with `suite.omissions`, `suite.failures`, `suite.interrupted` and `suite.flaky`.
The [runner](../../../e2e/bin/run-tests.sh) retains the latest attempts in
`log/e2e-results.json`.
With an unavailable Docker socket, the board status scenario reported one skip
for the missing throwaway store. With Docker it updated a board and verified
that the status persisted independently of the flow node's status.

## Controlled comparison

The two measurements used the same production and test inputs from `0545573f3`, before the new
regressions and the automatic APM fixture. Their test input SHA-256 was
`b6eb378488e8aad08841878dd8a63390c17db47a5f5f524fca024dd052ea1d29`.
The target was Linux amd64 with Go 1.27.5 and CGO enabled. Node was 24.22.0 for
the original report and 24.23.0 for the replay. Both runs used Vitest 5.1.2
for Dashboard and 4.1.12 for MCP. The replay exercised the six Go modules and
both Vitest projects. Four Go cases skipped and no suite failed.

| Metric | Original | With prerequisites and consumers |
| --- | ---: | ---: |
| Go statements | 27,875 / 37,534 (74.27%) | 29,177 / 37,534 (77.73%) |
| hybridflow-store statements | 3,252 / 5,324 (61.08%) | 4,207 / 5,324 (79.02%) |
| credentialstore statements | 31 / 132 (23.48%) | 112 / 132 (84.85%) |
| JS/TS statements | 23,641 / 35,538 (66.52%) | 24,100 / 36,568 (65.90%) |
| JS/TS lines | 20,392 / 29,562 (68.98%) | 20,809 / 30,436 (68.37%) |
| JS/TS functions | 5,581 / 9,043 (61.72%) | 5,671 / 9,284 (61.08%) |
| JS/TS branch arms | 15,093 / 25,266 (59.74%) | 15,382 / 25,928 (59.33%) |

**Go.** The library tests plus the worker packages `internal/core/httpbroker` and
`internal/hybridflow-runner/config` covered 104 of the same 132 statements.
The complete worker and store suites brought the union to 112. The detailed
report identifies the contributing suites on each shared block. PostgreSQL
accounted for 955 additional statements in the store alone.

To check the limited three-package result on the original sources, run the
following in `operation/worker`. Go resolves the local library through its module
replacement and instruments that library across all three test binaries. Read
the combined profile's total (78.8% in the reference run).

```sh
profile=$(mktemp)
trap 'rm -f "$profile"' EXIT
go test -count=1 -covermode=set -coverpkg=kiao/credentialstore -coverprofile="$profile" \
  kiao/credentialstore ./internal/core/httpbroker ./internal/hybridflow-runner/config
go tool cover -func="$profile"
```

**JS/TS.** Dashboard and MCP retained their own totals. Of 37 formerly unassigned
files, the two libraries account for 34. Nine yielded no executable counters.
The other 25 added **1,030 measurable statements**. Dashboard covered 56/61 in
`kiao-style`. Dashboard and MCP covered 403/969 in `kiao-worker`, including
16 statements seen only by MCP in `clipboard.ts`, `instantiate.ts` and `utils.ts`.
The larger denominator explains the lower aggregate percentage.

**Three files outside that measurement.** The worker embeds [the Pi extension](../../../operation/worker/internal/hybridflow-runner/harnesses/pi/kiao-bridge.ts)
and [the Node runtime check](../../../operation/worker/internal/toolbox/install/pi/kiao-node-check.cjs).
Their child runtimes have no JS/TS counters in the Go profile. The remaining
[Prettier settings](../../../exchange/dashboard/.prettierrc.cjs) configure tooling.
All three were unmeasured in that run. The December replay below measures both scripts directly.
The profiles also contained 50 JS/TS files with no statement counters and left
59 Go files without a block. None of those Go files declared a function.
Check for declarations and build constraints before trying to exercise them.

## Verification after the regressions

The later `npm run metrics` run used changed tests and Dashboard sources.
It reported **6,992 passes, three skips and no failures**. The two specialised
container images and the cross-machine publication accounted for the skips.
The publication passed separately on the temporary stack. The new tests brought
`credentialstore` to 119/132 statements and the worker client to 75/578.
The file, component and diff queries reproduced the selected suites from that run.

The [coverage tests](../../../package.json) run with `npm run test:architecture`.
They check database cleanup on failure, offline fallback, runner outcomes, consumer
selection, compatible locations, filtered scenarios, stale inputs and preservation
of denominators. All 38 Architecture tests passed. The nested conditional test
distinguishes two branch arms that start and end at identical positions.

An earlier full run reported failures in `TestBrowserShare`,
`TestChainReactivationWaitsForPreviousExecution` (including `resume`) and
`TestStoppingTheChatSuspendsTheRun`. All three passed in four targeted repetitions.
The failed snapshot entered the combined history. When `TestBrowserShare` failed
again, 10 of 35 repetitions reproduced two races. The [test](../../../operation/worker/internal/hybridflow-runner/http/browser_test.go)
now waits for the cancelled HTTP handler to return and for the previous driver to
release its process reservation. All 100 repetitions under coverage then passed.
The production protocols are unchanged.

An earlier publication scenario missed a dropdown click. The test now waits for
the matching option and confirms it with Enter.
One run missed the three Pi checks after preinstallation failed. The launcher
now reuses npm's cached tarballs across disposable installations. A fresh
installation of Pi 1.7.0 then worked with npm in offline mode.

In an unpacked base distribution without Git, the ordinary check produced the
same 4,063 imports, 43 elements and no violations with and without the new
measurement tooling. Its two analysis gaps and six unverified runtime contracts
were unchanged. With an unavailable Docker socket, the store suite reported
76 skips and 3,252/5,324 statements. The 125 MCP tests passed from the bundled
sources. Replaying the browser import in the unpacked checkout reproduced
35/39 EPUB statements. The ordinary report remained unchanged.

### Effect of importing the eight scenarios

The following pair uses the **same standalone report** after the regressions.
Its input SHA-256 was `09e9fd1010cfe0e7c5005afc19e43c647b01e4797c4a275f7cb1a8304e9a8262`.
Replaying the import left the file byte-for-byte unchanged. Every file retained
its standalone denominators. The additional hits include service startup,
the publication check and browser navigation.

| Metric | Standalone | With the selected scenarios |
| --- | ---: | ---: |
| Go statements | 29,187 / 37,534 | 29,779 / 37,534 |
| hybridflow-store statements | 4,207 / 5,324 | 4,319 / 5,324 |
| JS/TS statements | 24,121 / 36,605 | 25,802 / 36,605 |
| JS/TS lines | 20,825 / 30,467 | 22,256 / 30,467 |
| JS/TS functions | 5,681 / 9,308 | 6,235 / 9,308 |
| JS/TS branch arms | 15,415 / 26,017 | 16,553 / 26,017 |
| EPUB statements | 0 / 39 | 35 / 39 |
| kiao-style statements | 56 / 61 | 57 / 61 |
| kiao-worker statements | 412 / 969 | 471 / 969 |
| Worker client statements | 75 / 578 | 134 / 578 |

The EPUB scenario checks the displayed text and compares the stored book byte for
byte. Its counters reached 33/35 lines, 9/9 functions and 9/14 branch arms.
The import matched 441 Go files and contributed counters to 638 JS/TS files.
**Instrumentation** left 162 unmatched counters across both profiles in 34 JS/TS
files, including shifted positions around lazy imports. These files retained their
standalone measurements. Check each file's `gap` or the plan's **Incompatible
profiles** table before interpreting a miss. Additional pages and API-only
scenarios can also leave no browser counters.

## December 25, 2026 replay

The nightly summary for `8fe9ee4e` retained **10 empty captures** and **189
unpaired counters in 45 files**. It lacked page IDs and raw V8 profiles. The
following attribution comes from reproducing the conditions on the working tree
based on `6b37e129d`. The nightly results stand independently, including six
Playwright failures, four passes on retry, five skips and one Vitest failure.

**First divergence.** The original launcher rejected the first selection when
Vite updated a cache reached through a plugin fixture's `node_modules` symlink.
The Git revision and standalone digest were stable. The browser digest changed.
The launcher now skips installed trees and retains fixture sources, hidden files
and locks. The diagnostic runs used job-local evidence only. No rejected profile
entered the consolidated report.

**Pages.** The initial 13 cases produced 12 standard page captures in a 236.40 s
run (166,121 compressed bytes). Matching IDs and retries to the runner's results
reproduced all ten empty captures. The final selection added four controls, so
the difference in time and volume includes a change of scope.

| Scenarios under `e2e/tests/dashboard` | Empty before | Empty after | Evidence |
| --- | ---: | ---: | --- |
| [Four movie edits](../../../e2e/tests/dashboard/movie-edit.spec.ts) | 4 | 0 | Cleanup closed the page before fixture teardown. Collecting first yielded 533, 538, 537 and 537 scripts. |
| [Manual Live and the closed approval stream](../../../e2e/tests/dashboard/chat-permissions-disconnect.spec.ts) | 2 | 0 | Both tests deliberately disconnected the tab. Each yielded 557 scripts before closing. |
| [Fixed credentials](../../../e2e/tests/dashboard/credential-store.spec.ts), [built preview](../../../e2e/tests/dashboard/markdown-rendering.spec.ts), [built mindmap and Markdown](../../../e2e/tests/dashboard/startup.spec.ts) | 4 | 4 | Each skip followed fixture creation and preceded navigation. The blank page requested no script. |
| [PlantUML server](../../../e2e/tests/dashboard/plantuml-server.spec.ts) | 0 | 0 | The file-level skip ran before the fixture. No capture was due. |

**Counter comparison.** Three additional cases exercised the board panel,
mindmap clipboard and matrix export (104.16 s and 273,464 compressed bytes).
Together the two diagnostic selections supplied real profiles for 44 affected
files (186 unpaired counters). The closed chat tab accounted for the last file,
`ChatOpenTask.tsx`. To isolate positions from hits, the comparison used Vitest's
V8 maps and Vite's `transformRequest` output for all 45 files. The diagnostic
converted the served code with `ast-v8-to-istanbul` 1.1.1 and an empty list of
V8 functions. Both maps contained the checkout source byte for byte. The original
transforms reproduced every per-file gap count. The 189 entries count both
sides, including 32 Vitest and 42 Chromium statements, 49 Vitest and 66 Chromium
functions and **no branch arms**.

| First differing position | Entries | What restored the original positions |
| --- | ---: | --- |
| Callback after a dynamic import | 122 | Separate the rewritten URL from the suffix. It displaced 31 statement pairs and 30 function pairs. |
| First line of `internal-links.ts` | 4 | Separate Vite's environment assignment from the first statement and function. |
| Nested `() => () =>` | 51 | Map each verbatim prefix. In 17 places Vitest had collapsed two functions into one. At `ToolBars-ctx.tsx` line 98 the two starts are columns 15 and 21. |
| Multiline `useMemo` in `FolderBrowser-cmp.tsx` | 2 | Map the arrow on line 85 separately from the call on line 84. |
| Computed access to imported tables | 10 | Vitest's server-side transform treated reads like `definitions[id]` as import bindings. Evaluating the imported value before indexing retains the lookup. |

On the same application sources the standalone transform restored **17 functions
and 13 statements**. The latter include ten table reads and three initializers
previously merged with arrow bodies in `internal-links.ts`, `share.ts` and
`MovementAccumulator-ctx.ts`. Branch totals stayed fixed. The separate
[bridge tests](../../../operation/worker/internal/hybridflow-runner/harnesses/pi/kiao-bridge.test.mjs)
covered 6 statements, 2 functions and 4 branch arms. The [runtime tests](../../../operation/worker/internal/toolbox/install/pi/kiao-node-check.test.mjs)
covered 5 statements and 9 arms. The guard declares no functions. All nine Pi
tests passed. Prettier appears in the tooling exclusions.

### Instrumented replay and cost

Use Bash with the optional prerequisites above. Reuse `coverage.json` when its
inputs and revision still match. If a command fails, check the publication date
and the suite results before importing anything.

```bash
npm run coverage
E2E_SHARDS=1 E2E_CLAUDE_PERMISSIONS=1 KIAO_TEST_CONTAINER_EXEC=1 npm run coverage:e2e -- --hybridflow \
  tests/dashboard/{agent-publications,board-panel,board-status,chat-permissions-disconnect,credential-store,markdown-rendering,mindmap-edit/mindmap-clipboard,movie-edit,plantuml-server,plugin-smoke,startup}.spec.ts \
  --grep 'runs an unpublished agent|board and document have separate panels|a relation whose other note stayed behind|compares one profile and exports the adjusted requirements|changes a board status|Manual Live|closed Claude approval stream|prepares fixed credentials|built |renders PlantUML images|steps image|cuts a segment|reads back segments|opens segments|opens the criteria × options matrix and SVG'
npm run metrics -- --read --playwright dist/coverage/playwright.json
```

Node 24.24.0, Dashboard Vitest 5.1.2 and Vite 8.4.0 produced standalone input
`c3cb492ba2362fcf339131979aae2f2eb0f7ba76e372e23ad9fae9d8f1b7c798`.
The two measurements overlapped. These wall times describe the observed runs.

| Step | Elapsed | Output bytes |
| --- | ---: | ---: |
| Standalone suites | 748.64 s | 7,993,526 in `coverage.json` |
| Chromium and temporary services | 313.46 s | 6,051,060 in `playwright.json` |
| Reuse both profiles and run Conformance | 16.33 s | 10,583,962 in `with-playwright.json` and 3,628,932 in the consolidated `report.json` |

The report's `testCoverage` recorded **12 passes, five skips and 416 unselected
scenarios**. The 16 captures used 1,071,999 compressed bytes and the reader
processed 9,137,254 source bytes by path and digest. The four unused pages
left **zero unexplained losses**. All 45 files contributed with **zero unmatched
counters** across the selection. Of 1,179 browser and service profiles, 693 JS/TS
and 452 Go files contributed counters. The other 34 had no executable counters.

| Metric | Standalone | After import |
| --- | ---: | ---: |
| Go statements | 30,481 / 38,527 | 31,066 / 38,527 |
| JS/TS statements | 24,760 / 37,356 | 26,791 / 37,356 |
| JS/TS lines | 21,357 / 31,072 | 23,126 / 31,072 |
| JS/TS functions | 5,813 / 9,454 | 6,442 / 9,454 |
| JS/TS branch arms | 15,994 / 26,854 | 16,925 / 26,854 |

The import preserved both files' checksums, every standalone denominator and
each suite's outcomes. The standalone publication skip remained visible alongside
the browser's nested Go pass. **The combined test verdict was failed.**
`TestMuseDriverParkedTurnSurvivesQuiet` failed at the expected ask event and
passed five subsequent isolated runs under Go coverage. This left the failure
in the snapshot. The 58 Go files without counters declared no functions.
The separate dependency analysis reported two gaps and six unverified contracts.

## Behaviour to verify next

The [credential store regressions](../../../operation/credentialstore/storage_test.go)
check directory overlap, symbolic links, group-readable files and the rejection of
an incomplete vault without returning partial records. The [Dashboard consumer tests](../../../exchange/dashboard/src/core/files/service/workerClient.test.ts)
check the conditional save headers, the next revision, missing tags and preservation
of the precondition on HTTP 412 and 500. The following priorities come from the
controlled run. First check any corresponding browser scenarios.

1. **Protect concurrent edits.** Open the same revision in two editors and save
   different changes. Check that the first change survives and that the second
   editor can reconcile its draft. The controlled run reached only 66 of 578
   statements in [the worker client](../../../reference/kiao-worker/src/client.ts).
2. **Keep credentials scoped.** Exercise the [credential routes](../../../operation/worker/internal/hybridflow-runner/http/credentials.go)
   for absent or invalid Pi connections and verify the returned catalogue never
   discloses a secret. The measured Go run missed `piRequirements` and `testPiKey`.
3. **Protect a live installation.** Check [launcher recovery](../../kiao-launcher/instance.go)
   from stale instance files with isolated processes and temporary state. Verify
   that stopping one instance leaves another running.
4. **Read a protected book.** In the [EPUB reader](../../../exchange/dashboard/src/plugins/epub-view/MainView.tsx),
   check delivery of the bearer token, HTTP refusal, a failed fetch and the absence
   of a current file. These are the four remaining statement locations after import.

The Go aggregate crossed **75%** without adding an assertion. The JS/TS percentage
fell while more executions became visible. Use the figure as a question about
scope and risk. It controls no build or coverage verdict.
