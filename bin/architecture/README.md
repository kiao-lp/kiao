---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Dependency checks and measures

Run **`npm run conformance`** in the base checkout. It is the same uncached check
that [the shared build](../build-all.sh) runs before compiling. Use the
[build prerequisites](../README.md#nx-and-conformance) and make the
[catalogued MCP sources](../security/README.md#verify-coverage) available. The probes use
the root TypeScript installation and the worker and hybridflow-store Go test dependencies.
With those dependencies cached, the check runs offline before any application build.
It needs no running services, PostgreSQL, browser, scanner installation or Nx Cloud account.

| Purpose | Command |
| --- | --- |
| Install the pinned tools in CI | `npm ci` |
| Check declared boundaries and produce both artifacts | `npm run conformance` |
| Measure [test coverage](#test-coverage) without a dependency verdict | `npm run coverage` |
| Check dependencies and publish test coverage together | `npm run metrics` |
| Record [browser coverage](#playwright-coverage) on a temporary KIAO stack | `npm run coverage:e2e -- tests/dashboard/epub-reader.spec.ts` |
| Test the policy, extractors and calculations | `npm run test:architecture` |
| Inspect the projected graph or focus on a project | `./bin/nx.sh graph --file=stdout` or `./bin/nx.sh graph --focus=worker` |
| Regenerate Markdown from a saved report, without rescanning | `npm run plan` |

Archive **`dist/architecture/report.json` and `dist/architecture/plan.md`** together,
including on a boundary failure. The report contains the resolved model, observed units,
import evidence, decisions and coverage. The plan is a [pure rendering](plan.cjs) of it.
Both identify the Git revision, an input digest and the MCP content digests. In an archive without
Git, the revision is null and the digest identifies the inputs. Keep the separate
`dist/conformance-result.json` for the Nx rule verdicts.

## Test coverage

Use the project's Node.js 24 LTS toolchain (24.15 or later for Dashboard tests).
After `npm ci`, run **`npm run metrics`** from the base checkout. The [command](coverage/cli.cjs)
runs the instrumented suites and stages Conformance privately. It publishes
`dist/architecture-with-tests/report.json` and `plan.md` once. Select **KIAO with tests**
in Architecture. The regular build keeps its own `dist/architecture/` reports and history.
Neither measurement starts KIAO. Dependency installation can require network access.

Use **`npm run coverage`** for the detailed local report in `dist/coverage/coverage.json`.
The combined command also refreshes this file when it runs the tests. It contains the source revision, test inputs,
suite results, file owners, counters, statement locations and functions, plus JS/TS branch
arms. Keep it alongside the combined report if you need those details after the next run.
The smaller architecture snapshots retain the per-file and per-element counters.

| Question | Command from the checkout root |
| --- | --- |
| Which code changed since HEAD and was missed? | `npm run coverage -- --diff --uncovered` |
| Which changes since another revision were exercised? | `npm run coverage -- --diff --base HEAD~1` |
| How much of one component ran? | `npm run coverage -- --component worker.runner` |
| Which callers exercised the credential store? | `npm run coverage -- --component credentialstore` |
| Which tests covered one reference file? | `npm run --silent coverage -- --read --file reference/kiao-worker/src/utils.ts --json` |
| Where are the gaps in one file? | `npm run coverage -- --file operation/gitidentity/environment.go --uncovered` |
| What did the last full run measure for a plugin? | `npm run --silent coverage -- --read --component plugin.hybridflow --json` |

Filters combine. A file path may be a unique suffix. **Scoped runs** execute the
relevant suites in full, including the consumers of a selected library. They keep the full
measurement intact and save selected files in `dist/coverage/selection.json`.
`--read` requires matching inputs and the same suites for every selected file.
The result status reflects the selected files and their suites. With `--diff`, the
saved selection includes the base revision and only the affected locations.
Use `--json` with npm's `--silent` for machine-readable output. `--uncovered` filters
the locations printed while preserving the denominator. A file can have no counters.

**Diff scope.** Git supplies added and modified lines including indexed, unstaged and
untracked production files, relative to the base checkout. Deleted lines have no current
execution to measure. Go counts a whole instrumented block when it intersects the edits.
JS/TS counts statements, functions and branch arms starting on a changed line. A change
to tests alone has no production diff. Use a component or file filter for that case.

**Prerequisites.** The [store suite](../../operation/hybridflow-store/docs/README.md#tests)
uses a private PostgreSQL 16 container on a random loopback port. Docker can pull the
image on first use. The launcher ignores inherited database URLs, waits for TCP
readiness and removes the container after the tests. Without local Docker, the
offline cases still run and the report lists the omissions. The [suite inventory
and verification notes](coverage/verification.md) explain the other optional cases,
the separate Playwright run and the remaining behaviours to check.

**Measurement scope.** [Go selection](coverage/run.cjs) adds required modules with
local replacements to each consumer's `-coverpkg` list. The [reader](coverage/profiles.cjs)
counts each block once, weighted by its statement count. `go tool cover -func` reads
the union. Dashboard and the catalogued MCP run Vitest with their matching V8 providers.
The [MCP coverage export](coverage/stage-mcp.py) includes the pinned sources and the
[shared Hybridflow fixture](../../testdata/hybridflow/calls.json) at its checkout-relative path.
The [coverage configuration](coverage/references.cjs) resolves library exports to the
original TypeScript sources. Explicit globs include never-imported code. JS/TS lines
count distinct statement start lines. Any hit on that line counts it once. Each
function and each branch arm keeps its own counter.

**Embedded scripts.** Go coverage stops at the process boundary. The separate
`operation/worker/pi` suite uses Dashboard's pinned Vitest in Node to run the
[Pi extension](../../operation/worker/internal/hybridflow-runner/harnesses/pi/kiao-bridge.ts)
and the [runtime check](../../operation/worker/internal/toolbox/install/pi/kiao-node-check.cjs)
from their source files. The tests exercise permission decisions and Node version
and Zstandard checks. A Go test result supplies no JavaScript hits. Inspect either
file with `npm run coverage -- --read --file kiao-bridge.ts` or
`npm run coverage -- --read --file kiao-node-check.cjs`. The [Prettier settings](../../exchange/dashboard/.prettierrc.cjs)
configure a formatter. The inventory lists that file under `coverage.excluded` as
`tooling`, outside application totals.

**Provenance.** A file's `suites` lists the selected runners. Its `contributors` lists
the profiles used. Shared locations retain `hitBy` in the detailed report. Different
locations or weights make the file **partial**. The report identifies the conflict
and keeps the first profile, with the owning suite first when available. An absent
Vitest contributor also makes a shared file partial if another profile is available.
The inventory records test names for skips, failures and interrupted cases. Go
`successes` lists the package and name of each passed test or subtest. A package
with no tests contributes no skipped case. Vitest file errors appear in a suite's
`failedFiles` with `file` and `message`, and in **Test execution details** in the
published plan. A file that fails to load can leave all reported cases passing
while the suite fails. See the [CI checks](../ci/README.md) to locate a separate
execution of a skipped case.

**Interpretation.** Each metric divides covered items by measurable items, counting each
owned file once in its component and once in the enclosing container. Go and JS/TS have
separate denominators. A measured zero differs from a dash for missing or empty counters.
`testCoverage` records the date, digest, suites, files, overall counts and per-element
totals. The digest includes the architecture inputs, inventoried tests, project
configuration, coverage transforms and dependency locks.
The command checks the inputs again before publication. `coverage` describes dependency
analysis. Its verdict and the test result are independent.

Skipped tests or sources without a suite make test coverage **partial**. A failed suite
or missing Vitest result makes it **failed** and returns a nonzero exit code. Inspect
the available results even on failure. Conformance failures also fail the combined command.
Percentages have no blocking threshold. Execution alone cannot establish that an assertion
checks the intended behaviour.

In **Metrics**, expand **Test coverage** and a partial or failed suite to inspect
omissions and failures. Select a coverage metric and an element to inspect its files,
counts and contributors. When opening a historical evaluation, Dashboard warns if
inputs, reported tests, omissions, contributors or denominators differ from the latest
report, or if either run failed.

### Playwright coverage

**Browser results require an [explicit import](../../architecture/decisions/00021-playwright-coverage.md).**
For example, run the standalone measurement, record the EPUB scenario, then inspect
what the two runs missed. Run all commands from the base checkout.

```sh
npm run coverage
npm run coverage:e2e -- tests/dashboard/epub-reader.spec.ts
npm run --silent coverage -- --read --component plugin.epub-view --uncovered \
  --playwright dist/coverage/playwright.json --json
npm run metrics -- --read --playwright dist/coverage/playwright.json
```

Only **`coverage:e2e`** starts KIAO. The [launcher](coverage/browser-run.cjs) needs
the normal [Playwright prerequisites](../../AGENTS.md#e2e-tests-playwright), Chromium,
Go and Python with venv for APM. The launcher installs missing test packages
and runs [`kiao-mcp:build`](../../reference/project.json) once before starting the
stacks. This builds `kiao-worker` and the Dashboard MCP entry point that the worker
needs for [browser sharing](../../e2e/tests/dashboard/chat-browser.spec.ts).
`(cd e2e && npm ci)` also installs Chromium. The launcher uses one worker
by default. Set `E2E_SHARDS` between 1 and 6 to adjust concurrency. Supply spec paths
and optionally `--grep` or `--grep-invert`. Omit filters for the base suite.
The [runner](../../e2e/bin/run-tests.sh) owns the temporary stacks and ports.
Run only one browser invocation at a time.

**Board scenarios** require a separate store. Run
`npm run coverage:e2e -- --hybridflow tests/dashboard/board-status.spec.ts`
with one worker. The launcher starts a private PostgreSQL container and an
instrumented store on port 48380 with a temporary service token. Both stop at
the end of the run. Without Docker, the affected scenarios report their skips.
The launcher discards inherited store URLs, plugin paths and built Dashboard settings.
It accepts `E2E_CLAUDE_PERMISSIONS=1` and `E2E_VIBE=1` for the repository's controlled
harness fixtures. Production chunk and import map tests require a separate built
assembly and remain outside this source instrumentation.

For a long run, set `E2E_GLOBAL_TIMEOUT_MS` for Playwright and `E2E_BUDGET_SECONDS`
for the outer runner. The [published revision checks](../ci/README.md) set both
limits for the full suite. Both overrides must be positive decimal integers of
at most eight digits.

The launcher lists the available scenarios, runs the selection on temporary data and
replaces `dist/coverage/playwright.json`. Keep a copy before recording another selection.
The suite records its date, selected and unselected names, skips, failures, interruptions,
retries that passed and instrumentation gaps. A subset counts as **partial**.
For a failed, interrupted or recovered case, `suite.firstFailures` records the
scenario, ordered attempt statuses, first error location when available and
up to 12 lines of 300 characters each. The combined plan renders these excerpts
under **Playwright · first failures**. See the [CI guide](../ci/README.md) for replay.
Inspect `log/e2e-results.json` for the latest attempts. A failed suite returns a nonzero
exit code. Check the report date if setup stopped before publication.

Use **`--playwright PATH`** with a file, component, diff or full measurement.
The [importer](coverage/playwright.cjs) checks the standalone inputs and the browser
tests, fixtures (including hidden files), configuration and dependency lock.
It skips installed `node_modules` trees, including fixture links to mutable Vite
caches. A mismatch requires a new run.
`--read` alone always returns standalone results. To publish a combined evaluation
from saved data, `metrics -- --read` also requires the same Git revision and the
explicit browser path. Omit `--read` to run standalone tests again. The combined
details go to `dist/coverage/with-playwright.json` and the original standalone
profile stays available.

**Page lifetime.** Chromium can discard a document's V8 counters when another
document replaces it in the same tab. The [page fixture](../../e2e/tests/coverage.ts)
uses a Chromium DevTools session on the standard Playwright page. On a trusted
`beforeunload` in the main frame, a listener in an isolated world pauses execution
until the fixture has read the counters. Synthetic events used to flush view
state leave the counters untouched. Each read resets the counters, so the fixture
keeps every reading and collects the final one at teardown.

Use `closePage(page)` from the [harness](../../e2e/tests/harness.ts) when a scenario
or its cleanup closes that page. The helper takes the final reading before closing
the tab. Extra pages and contexts are outside this measurement. A test that never
creates the fixture owes no capture, including an API-only test or a skip before setup.

Each `coverage-page` annotation calls for one capture keyed by scenario ID and
retry. Inspect `suite.captures.empty` and `beforeClose` for names and attempts.
An empty capture is expected only if collection succeeded, the page stayed on
`about:blank` and the fixture observed no navigation or script request. A skipped
or passing test can still lose data. Unexpected closes, collection failures, missing,
unreadable or unassigned captures and unexplained empty pages appear in `suite.gaps`.
An empty or missed document reading leaves a gap even if the same attempt
collected scripts from other documents. Valid readings still contribute.
For an incomplete script, the gap includes the **source bytes** and **V8 function count**
returned by Chromium. A zero identifies which part was missing on that attempt.
The job reports compressed capture bytes and transformed source bytes processed
once per file and digest. Raw scripts, traces and ranges stay with the job.

**Check navigation coverage.** Run the [two-document regression](../../e2e/tests/coverage.spec.ts)
alone. It converts its own capture and checks both editors and the shared entry
point. Then measure the [format scenario](../../e2e/tests/dashboard/plugin-smoke.spec.ts)
separately so the regression cannot supply its missing hits. Check the contributors
and statement count for `TtstEditor.tsx` after the import.

```sh
E2E_SHARDS=1 npm run coverage:e2e -- tests/coverage.spec.ts
E2E_SHARDS=1 npm run coverage:e2e -- tests/dashboard/plugin-smoke.spec.ts --grep 'opens every core file type'
npm run coverage -- --file ttst-edit/TtstEditor.tsx --playwright dist/coverage/playwright.json
```

**Results and hits.** Count each selected scenario once by its final outcome.
Keep passes on retry in `flaky`, skips in `omissions` and errors in `failures` or
`interrupted`. A retry cannot erase an earlier collection gap. All attempts can
contribute execution. The worker, agent resource manager and optional board store
record Go coverage across the stack's lifetime, including setup and retries.
The publication scenario also supplies a Go profile. Its final attempt records
the nested result in `goTests` without adding a scenario pass or removing the
standalone skip. An absent or empty profile after a pass leaves a gap.
Hits identify contributing suites. They cannot identify an individual assertion.

**Source positions.** Both coverage configurations apply the same [Vite transform](coverage/source-locations.mjs)
after TypeScript and JSX lowering. It separates code from rewritten import URLs
and injected environment assignments, restores mappings for verbatim arrow prefixes
and preserves computed reads through imported bindings. Production builds are unchanged.
The [browser reader](coverage/browser-profile.cjs) combines V8 offsets only for
byte-identical scripts at the same path and verifies the mapped source against the checkout.

**Merge rule.** Keep each standalone counter once and take the union of hits on
one-to-one matches. Go blocks need identical extents and weights. JS/TS keys include
kind, start line and column, end line, function name (ignoring anonymous numbering)
or the enclosing branch's start, type and arm. A repeated key needs a known end
column unique on both sides. Unpaired hits add no credit. A missing baseline stays
unmeasured. The plan and `testCoverage.files[].gap` give the count and first
conflict. For every unresolved counter inspect `files[].unmatched` in
`dist/coverage/with-playwright.json` or a file query with `--json`. It records
the side, kind, source extent, reason and candidate counts.
See the [controlled comparison and remaining gaps](coverage/verification.md).

## Visual inspection and history

Open [Architecture → Evaluations](/docs/user-manual/dcms/files.md#architecture-evaluations)
in Dashboard to inspect the graph, matrix, findings and scores. The panel reads
the files directly. Running the check refreshes the views without an agent.

The [launcher](../nx.sh) marks a check in progress with `evaluation-pending` in
the output folder. [Publication](publish.cjs) replaces each complete file by rename
and clears the marker even when the published verdict blocks the build. A check
that stops before publication leaves the marker beside the last available report.
The next publication clears it.

Each publication retains the **ten previous reports** under
`history/report-<milliseconds>.json`, using the previous report's modification time
in Unix milliseconds. These files share the output directory's lifetime. Archive
the reports elsewhere for longer retention.

The optional v1 `boundaries` list projects the [same classifier](model.cjs) used for
observations onto every distinct ordered pair with an applicable decision. Each
entry carries `from`, `to`, `status` and `rule`. A missing pair in this list has no
resolved rule. An older report without the list only identifies policy for observed
imports. Observations, violations, scores and the verdict retain their own scope.

## Interpreting a check

The [enforced rule](rule/index.cjs) and the [evaluated rule](rule/coverage.cjs)
have different effects. Inspect `status` even on **exit 0**.

| Status | CI | Where to look |
| --- | --- | --- |
| `forbidden` | Fails | `violations` gives the rule, endpoints and source location or manifest pointer. |
| `incomplete` | Fails | A required input, unique owner, project, projected edge, parse or probe is missing or invalid. See `coverage.gaps[].blocking`. |
| `partial` | Continues with a warning | Inspect unresolved or computed imports, `review` relations, partial language coverage and `unverified` calls. |
| `conformant` | Continues | All checks in the declared scope completed and matched the policy. |

A violation takes precedence over incomplete coverage. Both lists remain available.
A broken definition or unavailable tool can stop the command before a report is produced.
Treat a nonzero exit as a failed check. **Scores never decide the verdict.**

## Maintaining a definition

The [base definition](../../architecture.json) follows the [v1 schema](definition.schema.json).
[ADR 00018](../../architecture/decisions/00018-assembly-dependency-definitions.md)
explains ownership and [ADR 00019](../../architecture/decisions/00019-boundary-scope.md)
explains how to choose a scope.

1. **Identify the element.** Give it a stable ID, kind, responsibility and root relative
   to the defining assembly. A component names its container as `parent`. The most specific
   declared root owns a file. Only the declared container may overlap its child. Files
   directly owned by a container contribute to its totals alongside all child units.
2. **Use existing inventories.** [Plugin IDs and descriptions](../../exchange/dashboard/src/plugins/catalogue.json)
   yield `plugin.<id>` components. External projects supply `package.json#kiaoPlugin`.
   The assembly passes the project list, independent of any store's runtime selection.
   Each plugin needs an `index.tsx`. [Source discovery](inventory.py) reuses the
   security inventory, adds untracked nonignored sources and reads MCP files from
   the catalogued package directory. A Go module gets its package prefix from
   `go.mod`. Give new build projects the same Nx name as the element.
3. **Define expectations.** Each rule has an ID and source selectors in `from`.
   A plain ID includes its children, `=id` selects the element itself. Kind selectors
   include `@plugin`, `@library`, `@container` and `@other-container` (a different
   enclosing container). Optional `within` restricts the destination scope.
   `only` closes that scope, `deny` forbids named destinations, and `allow` records
   expected destinations. A prohibition wins over any permission. A pair outside all
   matching rules needs review. Rules apply between distinct owners.
4. **Check both directions.** Inspect `relations` for the first proof and occurrence
   count and `imports` for every resolved site. A consumer's `scores[id].dependencies`
   and the provider's `scores[id].consumers` support reverse lookup. Compare
   `coverage.inventoried`, `analyzed`, `excluded` and the file-specific gaps.

Finer constraints within one element can still have local checks. The
[worker package test](../../operation/worker/internal/app/packages_test.go) also checks
imports inside the files and runner families. Run it with the worker's Go tests.

For an additional assembly, supply a Python inventory entry point via
`KIAO_ARCH_INVENTORY`. Call `inventory.export` with a combined source inventory,
its common root, the ordered assembly directories and the selected external plugin
directories. Each layer supplies its own `architecture.json`. Optional native
prerequisites name the manifest and a dependency ID or target directory.
Use `KIAO_ARCH_OUTPUT` for the assembly's artifact directory. The [Nx adapter](nx-plugin.cjs)
projects the resolved model and observations into one graph for Conformance.
Source files outside the Nx file map and aggregate module links use implicit edges.

## What the graph measures

| Relation | Source and limits |
| --- | --- |
| Build order | `build` reads Nx target `dependsOn`. `prerequisites` lists local npm `file:` inputs and supplied native manifest dependencies. |
| Assembly | `assembly` connects the host to its catalogue of available plugins. The build or a store can select a subset. |
| Code | `imports` records resolved direct production dependencies with file, line, specifier and type. Only these enter the scores. |
| Runtime | `runtime` compares configured calls with provider contracts. A verified case covers the named operation and configuration only. |

**Scope.** The inventory covers application, service, reference and launcher roots.
Tests, fixtures, declarations, generated outputs and build tooling are outside the
measures. [Go parsing](go-imports.go) uses the recorded host build context, package
directories and real import declarations. [Script parsing](imports.cjs) uses the
TypeScript AST for imports, re-exports, import types, literal `require` and dynamic
`import()`. It resolves local files, index files, Dashboard aliases and local npm
entry points against inventoried sources. Builtins, third-party libraries and assets
are excluded. Virtual modules and computed paths can remain unresolved. JVM and Dart
support covers explicit local import directives with source-level resolution. It does
not bind compiler symbols, generated classes, wildcard usage or implicit package access.
These results are partial even if the application compiles.

### Dashboard assembly evidence

Inspect **`assemblyImports`** in the report or **Plugin targets** in the plan.
The [assembly check](assembly.cjs) runs the [Vite hooks](../../exchange/dashboard/vite-plugins/assembly.ts)
for `serve` and `build` against the inventory's complete catalogue. It calls the
[Dashboard loader](../../exchange/dashboard/src/core/extensibility/assembly/pluginAssembly.ts)
with each ID and an unknown ID. The unknown ID must stay in `missing` without a module request.

- **Serve** covers the source mode used by Vite and Vitest. Each dynamic import from
  the generated `SOURCES` must reach the plugin's inventoried `index.tsx`. External
  projects use `/@fs/` with the checkout root represented by `/`.
- **Build** requires an empty `SOURCES` and compares each bundle URL under the test
  base `/probe/` with the input, output folder and entry filename of the
  [plugin build](../../exchange/dashboard/vite-plugins/pluginBuild.mjs).

The [extractor](imports.cjs) recognizes only the proven virtual import and bundle
call at their AST positions. Both modes use the existing host-to-plugin `assembly`
edges, so neither adds a production import to the scores. Other computed paths,
unknown virtual modules and direct plugin imports retain their usual checks.
This proves the requested destinations. Emitted files, shared exports and styles
are checked separately by the [Dashboard build](../../exchange/dashboard/scripts/build-assembly.mjs).

If **`No probe binding`** names an import in `vite.config.ts`, add its binding
in [`vite()`](assembly.cjs). Use the real implementation for assembly and routing.
A transform that only changes rendered content, such as Mermaid label wrapping,
can use `noop`. When the configuration fails to load, the probe reports the
configuration error once. The missing browser captures still block Conformance.

### Runtime evidence

Find an ID in **Runtime contracts** in the plan or in **`runtime[]`** in the report.
`observed` records the request and provider. Follow `evidence` from the client or
probe to the provider's source line. For example, from the base checkout run

```sh
node -p "require('./dist/architecture/report.json').runtime.find(c => c.id === 'browser.boards')"
```

The [script probes](script-probes.cjs) intercept `fetch` from the original clients.
They use the same-origin defaults and the first matching [Vite proxy](../../exchange/dashboard/vite.config.ts)
with `VITE_BACKEND_URL=http://worker`. The [worker proxy test](../../operation/worker/internal/hybridflow-runner/http/architecture_test.go)
dispatches requests through the runner's route table and captures each outgoing
request. [Contract checks](runtime.cjs) join the two observations by method and
rewritten path. All Go probes replace the outgoing HTTP transport in memory.

When a worker client operation moves, update its source location in the script probe.
Add any imported client modules to the inventory and bind their real exports in
`worker()`. [Source inventory](scripts.cjs) · [Script probes](script-probes.cjs)

| Contract | Configuration and operation established by the probe |
| --- | --- |
| `browser.documents` | Dashboard's worker factory and `listFiles` reach the files service at `GET /list`. |
| `browser.boards` | The Hybridflow client provider and `boards()` reach `GET /boards` through worker. The upstream origin must also match the runner heartbeat under the same store setting (C-007). |
| `browser.runner` | The conversation registry requests `GET /api/files/hybridflow-runner/conversations`. After rewriting, the route must belong to `worker.runner`. |
| `browser.agents` | The resource client provider and `agents()` reach the configured manager's `GET /agents` through worker. |
| `store.agents` | The [store router test](../../operation/hybridflow-store/adapters/httpapi/architecture_test.go) enables `AgentAPI` with the configured manager proxy and forwards `GET /agents/sample` to its `GET /agents/{id}` handler. |
| `tools.documents` | The catalogued MCP registrar's `files_list` handler uses its own client with `WORKER_URL=http://worker` and reaches `GET /list`. The report records the MCP revision in `revision.pins`. |
| `agent.fallback`, `agent.direct`, `runner.heartbeat` | The [runner test](../../operation/worker/internal/hybridflow-runner/boards/architecture_test.go) selects the store or manager for an agent lookup, then checks the store destination for the identified runner's heartbeat. |

Each required probe must return **one located capture**. Missing, duplicate or
failed probes block the check. The destination, method and path must match the
[declaration](../../architecture.json) and a literal Go mux registration or
`httpkit.Route` in the provider's `Routes` method. A component target requires its
own registration. A mismatch is **forbidden**. Additional assemblies can compare
action manifests with literal Express mounts and POST registrations. Expectations
declared without a probe or manifest remain unverified.

**Scope.** These samples check routing for the stated configurations. The
[source harness](scripts.cjs) supplies React hooks, unrelated Vite plugins and
MCP schema construction. The checks omit live deployments, other proxy configurations,
authorization, query and payload semantics, and handler responses. The coverage
counts here concern dependencies. Test coverage uses the separate instrumented suites.

## Calculating the indicators

Compute scores independently for each element over the same production graph.
A unit is a **Go package** or **one script, JVM or Dart source file**. Collapse repeated
imports to a single directed unit pair and ignore self-links. Include observed forbidden
arcs as well as permitted and unclassified arcs. Missing resolutions cannot supply arcs,
so compare scores only alongside their coverage and language mix.

- **Internal cohesion** is the number of distinct unordered internal pairs divided by
  `n × (n − 1) / 2` for `n` units. Reciprocal links contribute one pair. Fewer than two
  units give `null`.
- **External coupling** is `outgoing / (internal + outgoing)` for directed arcs starting
  inside the element. Zero originating arcs give `null`. Incoming external arcs are
  counted separately. Neighbours are the union of distinct dependency and consumer
  IDs. For a top-level element (including a library or tool), external components
  roll up to their enclosing container. A component retains the direct owner IDs.
  The detailed `relations` and `imports` always preserve both direct owners.

Both scores range from 0 to 1. Markdown shows percentages and a dash for `null`.
External services without source code have zero inventoried units and undefined scores.

### Hand calculation

Take A with units a, b, c and B with unit x. Observe a→b twice, b→a, b→c, a→x, c→x
and x→a. The [executable example](architecture.test.cjs) also adds an ignored self-link.

| A | Count | Score |
| --- | --- | --- |
| Internal unordered pairs | {a,b}, {b,c} out of 3 possible | **2/3 cohesion** |
| Directed arcs from A | 3 internal and 2 external, 5 total | **2/5 coupling** |
| Incoming and neighbours | 1 incoming, 1 consumer, 1 dependency, 1 unique neighbour B | Independent counts |

B has one unit and its only outgoing arc leaves B. Its cohesion is undefined and its
coupling is 1.
