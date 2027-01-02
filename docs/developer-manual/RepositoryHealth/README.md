---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Repository health

The **pre-commit hook** can block a commit, and **dependency checks** can
stop a build. **CI** verifies an already published revision, so a failure
leaves public `main` unchanged.

[Nightly checks](#nightly-publication-and-verification) ·
[Manual verification](#manual-verification) ·
[Commit and build](#commit-and-build-checks) ·
[Local checks](#local-tests-scans-and-measurements) ·
[Architecture panel](#architecture-panel)

## Nightly publication and verification

<!-- kiao:diagram
```hybridflow
{
  "linkStyle": "curves",
  "showStatuses": false,
  "workflows": [{"id":"ae3607e5-146b-4228-8dc2-9cf4bf4b766c","name":"A · Nightly publication and verification"}],
  "flowNodes": [
    {"id":"a3492473-7775-4c90-a400-d1176b11c466","type":"system-script","title":"Publish the base files","status":"draft","spot":{"x":192,"y":218},"size":{"w":160,"h":82},"workflow":"ae3607e5-146b-4228-8dc2-9cf4bf4b766c","onSuccess":{"flowNodes":["46b99ac0-a32f-447c-b5dc-7650b47f9546"]}},
    {"id":"46b99ac0-a32f-447c-b5dc-7650b47f9546","type":"gateway","title":"2 workflows","status":"draft","spot":{"x":370,"y":219},"size":{"w":106,"h":112},"workflow":"ae3607e5-146b-4228-8dc2-9cf4bf4b766c","onSuccess":{"flowNodes":["0f6985bf-0060-4da2-a8d9-00f850b14347","9e86bbef-ae0b-46f3-9a74-5a4878f84aca","f3c98389-acb9-4e97-88b5-d76036eefc6c","5e8329fb-19a2-4e59-b72f-ac2bf85d7bae"]}},
    {"id":"fda987ee-1dad-41ba-828b-950889ba0b67","type":"start","title":"23:30 Paris time","status":"draft","spot":{"x":36,"y":228},"size":{"w":136,"h":96},"workflow":"ae3607e5-146b-4228-8dc2-9cf4bf4b766c","onSuccess":{"flowNode":"a3492473-7775-4c90-a400-d1176b11c466","mode":"end"}},
    {"id":"0f6985bf-0060-4da2-a8d9-00f850b14347","type":"system-script","title":"Run tests and measure coverage","status":"draft","spot":{"x":518,"y":56},"size":{"w":172,"h":82},"workflow":"ae3607e5-146b-4228-8dc2-9cf4bf4b766c","onSuccess":{"flowNodes":["48371c85-6942-4a1e-ba4b-338ba721c5bf"]}},
    {"id":"9e86bbef-ae0b-46f3-9a74-5a4878f84aca","type":"system-script","title":"Build and test Dashboard","status":"draft","spot":{"x":518,"y":164},"size":{"w":172,"h":82},"workflow":"ae3607e5-146b-4228-8dc2-9cf4bf4b766c","onSuccess":{"flowNodes":["48371c85-6942-4a1e-ba4b-338ba721c5bf"]}},
    {"id":"f3c98389-acb9-4e97-88b5-d76036eefc6c","type":"system-script","title":"Scan code and dependencies","status":"draft","spot":{"x":518,"y":272},"size":{"w":172,"h":82},"workflow":"ae3607e5-146b-4228-8dc2-9cf4bf4b766c","onSuccess":{"flowNodes":["48371c85-6942-4a1e-ba4b-338ba721c5bf"]}},
    {"id":"5e8329fb-19a2-4e59-b72f-ac2bf85d7bae","type":"system-script","title":"Verify the export and test the image","status":"draft","spot":{"x":518,"y":380},"size":{"w":172,"h":82},"workflow":"ae3607e5-146b-4228-8dc2-9cf4bf4b766c","onSuccess":{"flowNodes":["48371c85-6942-4a1e-ba4b-338ba721c5bf"]}},
    {"id":"48371c85-6942-4a1e-ba4b-338ba721c5bf","type":"gateway","title":"4 results","status":"draft","spot":{"x":734,"y":219},"size":{"w":106,"h":112},"workflow":"ae3607e5-146b-4228-8dc2-9cf4bf4b766c","onSuccess":{"flowNodes":["dae0c01f-2235-4d8d-9563-92ad5c3d09ed"]}},
    {"id":"dae0c01f-2235-4d8d-9563-92ad5c3d09ed","type":"system-script","title":"Validate and combine reports","status":"draft","spot":{"x":858,"y":218},"size":{"w":160,"h":82},"workflow":"ae3607e5-146b-4228-8dc2-9cf4bf4b766c","onSuccess":{"flowNodes":["f742cfd8-a410-4e1e-bdf5-83aa59006732"]}},
    {"id":"f742cfd8-a410-4e1e-bdf5-83aa59006732","type":"system-script","title":"Commit results to source main","status":"draft","spot":{"x":1050,"y":218},"size":{"w":160,"h":82},"workflow":"ae3607e5-146b-4228-8dc2-9cf4bf4b766c"}
  ]
}
```
-->
![Nightly publication and CI through report delivery](README.assets/01-hybridflow.svg)

The nightly Hybridflow workflow exports the base files from source `main` as **one
public commit**, excluding `ci-results/`. It dispatches two workflows on
**GitHub Actions**. *Verify published KIAO* takes `public_sha`. *Verify
KIAO image* also takes `source_sha` so it can compare the two trees.

<!-- kiao:diagram
```mermaid
---
config:
  layout: dagre
  htmlLabels: false
  themeCSS: ".edgeLabel rect { opacity: 1 }"
  flowchart: {rankSpacing: 34, nodeSpacing: 26, wrappingWidth: 184}
---
flowchart TD
    src[("Source main")] --&gt;|Base files| publish(["Publish the base files"])
    publish --&gt;|Public commit| pub[("Public main")]
    pub --&gt;|Published code| verify(["Verify published KIAO"])
    pub --&gt;|Published tree| image(["Verify KIAO image"])
    src --&gt;|Source tree| image
    verify --&gt;|Job results and reports| artifacts[("GitHub Actions artifacts")]
    image --&gt;|Image check results| artifacts
    artifacts --&gt;|Four job archives| combine(["Validate and combine reports"])
    combine --&gt;|Verdict and reports| results[("Source main · ci-results/")]
```
-->
![Mermaid diagram 2](README.assets/02-mermaid.svg)

Each [Ubuntu job](../../../bin/ci/verify.py "Exit codes go to dist/nightly/checks.json.") continues after a command fails. Any nonzero exit code **fails the job**.
GitHub keeps the archives for **one day**.

| Job | What it checks | What fails the job |
| --- | --- | --- |
| `metrics` | Dependencies, Go and Vitest suites, Playwright scenarios and [coverage](../../../bin/architecture/README.md#test-coverage "Only instrumented runs contribute coverage counters.") | A dependency violation, an incomplete check, a failed suite or an invalid profile. Coverage has no minimum threshold. |
| `build` | Tooling, migrations, agent packages, shared build and Dashboard | Build errors or a required browser scenario that fails or does not run. |
| `security` | [Locked dependencies, Go calls and source patterns](../../../bin/security/README.md#verify-coverage "OSV-Scanner, govulncheck and Semgrep report findings separately from scanner errors.") | Incomplete scans. Findings call for review. |
| `image` | [Export, image startup and worker state after restart](../../../bin/ci/README.md#image-checks "The job tests local Docker images without publishing them.") | An export mismatch stops the image build. Startup or restart failures also fail the job. |

The workflow checks the **revision, run ID, attempt and report digest**.
It rejects stale results if the base files or public commit changed.
Otherwise it commits the summary and available reports to source `main`.

On the nightly board, set `settings.extra.requireHybridflow` to the string `"true"` on
AI cards that read or write Hybridflow, such as **Créer les tâches correctives**. Keep
the existing settings when patching the card and select an agent that supplies
`kiao-hybridflow`. [Card settings and patch procedure](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/chain-runs.md#require-hybridflow-for-an-ai-card)

| File under `ci-results/` | Contents |
| --- | --- |
| `summary.md` and `summary.json` | Verdict, run IDs, command outcomes and [consolidated test totals](../../../bin/ci/README.md#find-the-result-of-an-optional-test "A matching test in another job can resolve a skip without adding coverage counters.") |
| `tests/results.json` | Counts by suite from `metrics` and `build` |
| `architecture/report.json` and `architecture/plan.md` | Dependency evidence, scores and coverage from `metrics` |
| `security/report.json` | Scanner results and findings from `security` |

Missing required evidence or a failed check yields **failure**. Passing
tests can still leave **partial coverage** when some code was never measured.

After report delivery, the Hybridflow maintenance workflow runs four analyses in
parallel. Two review the check results and the architecture. The other two look
for **new stable major releases of supported harnesses and runtimes** and **new
stable releases of libraries and Docker images**. Confirmed findings become tasks
on the same dated maintenance board. Cleanup removes the shared checkout once all
four analyses confirm the same report commit and maintenance board.

## Manual verification

<!-- kiao:diagram
```hybridflow
{
  "linkStyle": "curves",
  "showStatuses": false,
  "workflows": [{"id":"63c8bd8e-f123-40f7-a5ed-1fba1f7c2d44","name":"B · Manual verification"}],
  "flowNodes": [
    {"id":"fa683d16-c726-451d-9056-0685eb150cc9","type":"human","title":"Select the public commit","status":"draft","spot":{"x":192,"y":648},"size":{"w":160,"h":82},"workflow":"63c8bd8e-f123-40f7-a5ed-1fba1f7c2d44","onSuccess":{"flowNode":"650f38a4-60d5-4625-97d9-4f93e842b91c","mode":"end"}},
    {"id":"650f38a4-60d5-4625-97d9-4f93e842b91c","type":"gateway","title":"1 workflow","status":"draft","spot":{"x":370,"y":649},"size":{"w":106,"h":112},"workflow":"63c8bd8e-f123-40f7-a5ed-1fba1f7c2d44","onSuccess":{"flowNodes":["e56690f2-ea73-46ee-b113-bc10a94af34c","2f37708c-aafd-4610-a503-d057fef6c20d","81e63b1b-aec7-4422-91d1-a9dc1c783a46"]}},
    {"id":"e2a4e5bc-0a26-44fd-8c0f-8e3611b0a10d","type":"start","title":"Manual dispatch","status":"draft","spot":{"x":36,"y":658},"size":{"w":136,"h":96},"workflow":"63c8bd8e-f123-40f7-a5ed-1fba1f7c2d44","onSuccess":{"flowNode":"fa683d16-c726-451d-9056-0685eb150cc9","mode":"end"}},
    {"id":"e56690f2-ea73-46ee-b113-bc10a94af34c","type":"system-script","title":"Run tests and measure coverage","status":"draft","spot":{"x":518,"y":540},"size":{"w":172,"h":82},"workflow":"63c8bd8e-f123-40f7-a5ed-1fba1f7c2d44","onSuccess":{"flowNodes":["7bf6409a-6158-42e1-bf8a-c6526d095f21"]}},
    {"id":"2f37708c-aafd-4610-a503-d057fef6c20d","type":"system-script","title":"Build and test Dashboard","status":"draft","spot":{"x":518,"y":648},"size":{"w":172,"h":82},"workflow":"63c8bd8e-f123-40f7-a5ed-1fba1f7c2d44","onSuccess":{"flowNodes":["7bf6409a-6158-42e1-bf8a-c6526d095f21"]}},
    {"id":"81e63b1b-aec7-4422-91d1-a9dc1c783a46","type":"system-script","title":"Scan code and dependencies","status":"draft","spot":{"x":518,"y":756},"size":{"w":172,"h":82},"workflow":"63c8bd8e-f123-40f7-a5ed-1fba1f7c2d44","onSuccess":{"flowNodes":["7bf6409a-6158-42e1-bf8a-c6526d095f21"]}},
    {"id":"7bf6409a-6158-42e1-bf8a-c6526d095f21","type":"gateway","title":"3 results","status":"draft","spot":{"x":734,"y":649},"size":{"w":106,"h":112},"workflow":"63c8bd8e-f123-40f7-a5ed-1fba1f7c2d44","onSuccess":{"flowNodes":["6cd47ed5-a920-43ac-b55e-6ad07e5d13cc"]}},
    {"id":"6cd47ed5-a920-43ac-b55e-6ad07e5d13cc","type":"system-script","title":"Keep artifacts in GitHub Actions","status":"draft","spot":{"x":858,"y":648},"size":{"w":160,"h":82},"workflow":"63c8bd8e-f123-40f7-a5ed-1fba1f7c2d44"}
  ]
}
```
-->
![Hybridflow board 3](README.assets/03-hybridflow.svg)

[Verify published KIAO](../../../.github/workflows/verify.yml "Pushes and pull requests do not dispatch this workflow.") accepts the full commit ID in `public_sha`.
The [`metrics`, `build` and `security` jobs](#nightly-publication-and-verification)
run only when the selected branch is `main` and the ID matches its tip.

The nightly workflow collects only the runs it starts, so **manual runs leave
`ci-results/` unchanged**. GitHub keeps their artifacts for one day.

<!-- kiao:diagram
```mermaid
---
config:
  layout: dagre
  htmlLabels: false
  themeCSS: ".edgeLabel rect { opacity: 1 }"
  flowchart: {rankSpacing: 34, nodeSpacing: 26, wrappingWidth: 184}
---
flowchart TD
    main[("Public main")] --&gt;|Code and commit ID| jobs(["Verify published KIAO"])
    developer[Developer] --&gt;|public_sha| jobs
    jobs --&gt;|Checks and reports| tmp[("Job workspace · dist/nightly/")]
    jobs --&gt;|HTML report and traces| pw[("Playwright reports")]
    tmp --&gt;|JSON and Markdown| upload(["Archive results"])
    pw --&gt;|Browser diagnostics| upload
    upload --&gt;|ZIP archives| actions[("GitHub Actions artifacts")]
```
-->
![Mermaid diagram 4](README.assets/04-mermaid.svg)

Each [job archive](../../../bin/ci/README.md "The archives are kiao-metrics, kiao-build and kiao-security.") contains `checks.json`. The metrics archive adds `report.json`
and `plan.md`, and the security archive adds `security.json`.
[Playwright diagnostics](../../../bin/ci/README.md#inspect-a-playwright-failure) have a separate archive.

## Commit and build checks

<!-- kiao:diagram
```hybridflow
{
  "linkStyle": "curves",
  "showStatuses": false,
  "workflows": [{"id":"3449d103-cb47-434a-be23-2775297b0ce6","name":"C · Commit and build checks"}],
  "flowNodes": [
    {"id":"717a18fb-4972-4abb-be19-42becc9991f8","type":"system-script","title":"Check file sizes and scan staged changes for secrets","status":"draft","spot":{"x":248,"y":916},"size":{"w":224,"h":82},"workflow":"3449d103-cb47-434a-be23-2775297b0ce6","onSuccess":{"flowNodes":["51b663d9-902e-4c91-af98-6302fbc1ca0a"]}},
    {"id":"51b663d9-902e-4c91-af98-6302fbc1ca0a","type":"system-script","title":"Allow or block the commit","status":"draft","spot":{"x":496,"y":916},"size":{"w":188,"h":82},"workflow":"3449d103-cb47-434a-be23-2775297b0ce6"},
    {"id":"4fc8c746-262e-4632-88b0-8cd29e4093e1","type":"start","title":"git commit","status":"draft","spot":{"x":36,"y":926},"size":{"w":182,"h":96},"workflow":"3449d103-cb47-434a-be23-2775297b0ce6","onSuccess":{"flowNode":"717a18fb-4972-4abb-be19-42becc9991f8","mode":"end"}},
    {"id":"f9d22099-ff1d-4673-acd8-fcbaa343420d","type":"system-script","title":"Check dependency boundaries","status":"draft","spot":{"x":248,"y":1026},"size":{"w":224,"h":82},"workflow":"3449d103-cb47-434a-be23-2775297b0ce6","onSuccess":{"flowNodes":["5cdd53d1-48a7-4ee4-9fda-45168bc35d16"]}},
    {"id":"5cdd53d1-48a7-4ee4-9fda-45168bc35d16","type":"system-script","title":"Compile if the check allows it","status":"draft","spot":{"x":496,"y":1026},"size":{"w":188,"h":82},"workflow":"3449d103-cb47-434a-be23-2775297b0ce6"},
    {"id":"c0eaf384-6f1f-4e05-9c98-a0050c7d7178","type":"start","title":"build-all.sh","status":"draft","spot":{"x":36,"y":1036},"size":{"w":182,"h":96},"workflow":"3449d103-cb47-434a-be23-2775297b0ce6","onSuccess":{"flowNode":"f9d22099-ff1d-4673-acd8-fcbaa343420d","mode":"end"}}
  ]
}
```
-->
![Hybridflow board 5](README.assets/05-hybridflow.svg)

The installed [pre-commit hook](../../../bin/security/pre-commit "Size warnings apply above 50 KiB for selected source files and 90 KiB for tests.") checks **staged changes**.
Only selected Gitleaks matches **block the commit**. Other matches, scanner
errors and oversized files produce warnings.

<!-- kiao:diagram
```mermaid
---
config:
  layout: dagre
  htmlLabels: false
  themeCSS: ".edgeLabel rect { opacity: 1 }"
  flowchart: {rankSpacing: 34, nodeSpacing: 26, wrappingWidth: 184}
---
flowchart TD
    index[("Git index")] --&gt;|Staged diff and file sizes| hook(["Pre-commit hook"])
    hook --&gt;|Exit code| git[Git]
    hook --&gt;|Findings and warnings| terminal[Terminal]
    tree[("Working tree")] --&gt;|Imports, calls and rules| rules(["Conformance"])
    rules --&gt;|Verdict| build(["Shared build"])
    rules --&gt;|Report and plan| reports[("dist/architecture/")]
    build --&gt;|Revision stamp| stamp[("dist/")]
```
-->
![Mermaid diagram 6](README.assets/06-mermaid.svg)

The [shared build](../../../bin/README.md#the-shared-build-stage) checks observed dependencies against
[`architecture.json`](../../../architecture.json). A [verdict](../../../bin/architecture/README.md#interpreting-a-check "dist/conformance-result.json records the Nx rule verdicts.") of `forbidden` or
`incomplete` **stops compilation**. A `partial` result warns and allows it
to continue. A successful build writes `dist/kiao-build-revision`.
[Cohesion and coupling](../../../bin/architecture/README.md#calculating-the-indicators "Cohesion measures internal connections. Coupling measures the share of dependencies that leave an element.") have no blocking threshold.

## Local tests, scans and measurements

<!-- kiao:diagram
```hybridflow
{
  "linkStyle": "curves",
  "showStatuses": false,
  "workflows": [{"id":"664b4d58-32ea-4644-9404-a82a2869786f","name":"D · Local tests, scans and measurements"}],
  "flowNodes": [
    {"id":"fdf23d7e-939f-4baf-92b8-53cdc223fe6d","type":"system-script","title":"Run selected Go, Vitest or Playwright tests","status":"draft","spot":{"x":248,"y":1210},"size":{"w":208,"h":82},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f","onSuccess":{"flowNodes":["7fb96434-8bbc-4da8-b4ce-4374655e88d0"]}},
    {"id":"7fb96434-8bbc-4da8-b4ce-4374655e88d0","type":"human","title":"Review the test results","status":"draft","spot":{"x":496,"y":1210},"size":{"w":188,"h":82},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f"},
    {"id":"cbb6578b-d787-4d4e-83ec-01499a4f521f","type":"start","title":"Targeted test","status":"draft","spot":{"x":36,"y":1220},"size":{"w":182,"h":96},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f","onSuccess":{"flowNode":"fdf23d7e-939f-4baf-92b8-53cdc223fe6d","mode":"end"}},
    {"id":"7a364fd3-9859-49f8-b293-d05f576dbcb3","type":"system-script","title":"Scan dependencies, Go calls and source code","status":"draft","spot":{"x":248,"y":1320},"size":{"w":208,"h":82},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f","onSuccess":{"flowNodes":["138e491c-8c45-4c18-8da2-c3b986c41036"]}},
    {"id":"138e491c-8c45-4c18-8da2-c3b986c41036","type":"system-script","title":"Report findings and scan errors","status":"draft","spot":{"x":496,"y":1320},"size":{"w":188,"h":82},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f"},
    {"id":"df93af06-d329-4946-8f46-0e1c05e35bec","type":"start","title":"Local security scan","status":"draft","spot":{"x":36,"y":1330},"size":{"w":182,"h":96},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f","onSuccess":{"flowNode":"7a364fd3-9859-49f8-b293-d05f576dbcb3","mode":"end"}},
    {"id":"784de2f6-15d0-4689-b100-9465f1131592","type":"system-script","title":"Compare imports and calls with the rules","status":"draft","spot":{"x":248,"y":1430},"size":{"w":208,"h":82},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f","onSuccess":{"flowNodes":["93d9ee85-7e32-44a9-836b-380ed175395e"]}},
    {"id":"93d9ee85-7e32-44a9-836b-380ed175395e","type":"system-script","title":"Report violations, cohesion and coupling","status":"draft","spot":{"x":496,"y":1430},"size":{"w":188,"h":82},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f"},
    {"id":"c8095921-6cbe-4e18-8e4e-833f41ed9546","type":"start","title":"npm run conformance","status":"draft","spot":{"x":36,"y":1440},"size":{"w":182,"h":96},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f","onSuccess":{"flowNode":"784de2f6-15d0-4689-b100-9465f1131592","mode":"end"}},
    {"id":"3a97a9ec-298d-4607-9cab-b5750d4e6ee5","type":"system-script","title":"Measure Go and Vitest coverage","status":"draft","spot":{"x":248,"y":1540},"size":{"w":208,"h":82},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f","onSuccess":{"flowNodes":["e9bebad8-c251-412c-8c23-48ad1576b348"]}},
    {"id":"e9bebad8-c251-412c-8c23-48ad1576b348","type":"system-script","title":"Identify untested code","status":"draft","spot":{"x":496,"y":1540},"size":{"w":188,"h":82},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f"},
    {"id":"61d7fd4d-4694-4b32-a693-201656ae4792","type":"start","title":"npm run coverage","status":"draft","spot":{"x":36,"y":1550},"size":{"w":182,"h":96},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f","onSuccess":{"flowNode":"3a97a9ec-298d-4607-9cab-b5750d4e6ee5","mode":"end"}},
    {"id":"c5339eb2-042b-4e4d-938c-239bf3197997","type":"system-script","title":"Run browser tests in Chromium","status":"draft","spot":{"x":248,"y":1650},"size":{"w":208,"h":82},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f","onSuccess":{"flowNodes":["9e635639-f11e-4ecf-b5a1-34de1960ff5c"]}},
    {"id":"9e635639-f11e-4ecf-b5a1-34de1960ff5c","type":"system-script","title":"Save the Playwright coverage profile","status":"draft","spot":{"x":496,"y":1650},"size":{"w":188,"h":82},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f"},
    {"id":"40397b7b-1098-46c8-9c2f-346f24cb5449","type":"start","title":"npm run coverage:e2e","status":"draft","spot":{"x":36,"y":1660},"size":{"w":182,"h":96},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f","onSuccess":{"flowNode":"c5339eb2-042b-4e4d-938c-239bf3197997","mode":"end"}},
    {"id":"18d5d5c5-6f72-48d5-8955-4c7d21cc94fc","type":"system-script","title":"Check dependencies and measure coverage","status":"draft","spot":{"x":248,"y":1760},"size":{"w":208,"h":82},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f","onSuccess":{"flowNodes":["f614ea24-6d0c-4751-b009-10a336d8e2e9"]}},
    {"id":"f614ea24-6d0c-4751-b009-10a336d8e2e9","type":"system-script","title":"Write the combined report","status":"draft","spot":{"x":496,"y":1760},"size":{"w":188,"h":82},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f"},
    {"id":"63d4d1de-1cb1-49c6-a338-5d986ad97490","type":"start","title":"npm run metrics","status":"draft","spot":{"x":36,"y":1770},"size":{"w":182,"h":96},"workflow":"664b4d58-32ea-4644-9404-a82a2869786f","onSuccess":{"flowNode":"18d5d5c5-6f72-48d5-8955-4c7d21cc94fc","mode":"end"}}
  ]
}
```
-->
![Hybridflow board 7](README.assets/07-hybridflow.svg)

Developers can run each [local check](LocalChecks.md "Commands, input scopes and output files for each check.") independently on the working tree.
**Conformance** reports dependency violations, cohesion and coupling.
**Metrics** adds test coverage to a separate report.

<!-- kiao:diagram
```mermaid
---
config:
  layout: dagre
  htmlLabels: false
  themeCSS: ".edgeLabel rect { opacity: 1 }"
  flowchart: {rankSpacing: 34, nodeSpacing: 26, wrappingWidth: 184}
---
flowchart TD
    tree[("Working tree")] --&gt;|Code and lockfiles| scan(["Security scan"])
    tree --&gt;|Code and tests| suites(["Run tests"])
    scan --&gt;|JSON findings| terminal[Terminal]
    suites --&gt;|Test outcomes| terminal
    suites --&gt;|Browser results| logs[("log/")]
    tree --&gt;|Imports, calls and rules| rules(["Conformance"])
    suites --&gt;|Go and Vitest counters| unit[("coverage.json")]
    suites --&gt;|V8 counters| browser[("playwright.json")]
    unit --&gt;|Suite coverage| metrics(["Metrics"])
    browser --&gt;|Imported coverage| metrics
    rules --&gt;|Dependency evidence| metrics
    rules --&gt;|Report and plan| plain[("architecture/")]
    metrics --&gt;|Report and plan| combined[("architecture-with-tests/")]
```
-->
![Mermaid diagram 8](README.assets/08-mermaid.svg)

| Result | Local destination |
| --- | --- |
| [Test outcomes](LocalChecks.md#tests) | Terminal, plus `log/e2e-summary.txt` and `log/e2e-results.json` for Playwright |
| [Security findings and scan errors](../../../bin/security/README.md) | JSON on standard output |
| [Coverage profiles](LocalChecks.md#measurements) | `dist/coverage/` holds the full, selected and browser measurements |
| Dependency reports and plans | `dist/architecture/` for **KIAO** and `dist/architecture-with-tests/` for **KIAO with tests** |

[Browser coverage](../../../bin/architecture/README.md#playwright-coverage "An explicit import checks the revision and inputs before combining profiles.") enters Metrics only on import. The combined details
go to `dist/coverage/with-playwright.json`, so the standalone profile stays available.

## Architecture panel

<!-- kiao:diagram
```hybridflow
{
  "linkStyle": "curves",
  "showStatuses": false,
  "workflows": [{"id":"b5137062-ff67-411b-bdc9-a88e391949c8","name":"E · Architecture panel"}],
  "flowNodes": [
    {"id":"c57e8191-b775-47cf-98fc-bf1449c932ff","type":"system-script","title":"Fetch nightly results from source main","status":"draft","spot":{"x":248,"y":1944},"size":{"w":208,"h":82},"workflow":"b5137062-ff67-411b-bdc9-a88e391949c8","onSuccess":{"flowNodes":["535bef43-c236-40dc-acd0-1c82b6e23095"]}},
    {"id":"535bef43-c236-40dc-acd0-1c82b6e23095","type":"system-script","title":"Update local files in ci-results/","status":"draft","spot":{"x":496,"y":1944},"size":{"w":188,"h":82},"workflow":"b5137062-ff67-411b-bdc9-a88e391949c8"},
    {"id":"1fad47f3-bfab-4710-83b4-8d158b6868bf","type":"start","title":"git pull","status":"draft","spot":{"x":36,"y":1954},"size":{"w":182,"h":96},"workflow":"b5137062-ff67-411b-bdc9-a88e391949c8","onSuccess":{"flowNode":"c57e8191-b775-47cf-98fc-bf1449c932ff","mode":"end"}},
    {"id":"8ff78704-3500-4a81-94f7-251d16f849b8","type":"system-script","title":"Resolve the selected project’s report path","status":"draft","spot":{"x":248,"y":2054},"size":{"w":208,"h":82},"workflow":"b5137062-ff67-411b-bdc9-a88e391949c8","onSuccess":{"flowNodes":["fb7049dc-7430-47f1-875c-f80889fc4a82"]}},
    {"id":"fb7049dc-7430-47f1-875c-f80889fc4a82","type":"system-script","title":"Read the report and display its metrics","status":"draft","spot":{"x":496,"y":2054},"size":{"w":188,"h":82},"workflow":"b5137062-ff67-411b-bdc9-a88e391949c8"},
    {"id":"ffc3d532-7c50-4de4-ac66-48dabdbbd21b","type":"start","title":"Architecture → Evaluations","status":"draft","spot":{"x":36,"y":2064},"size":{"w":182,"h":112},"workflow":"b5137062-ff67-411b-bdc9-a88e391949c8","onSuccess":{"flowNode":"8ff78704-3500-4a81-94f7-251d16f849b8","mode":"end"}}
  ]
}
```
-->
![Hybridflow board 9](README.assets/09-hybridflow.svg)

[Architecture → Evaluations](../../user-manual/dcms/files.md#architecture-evaluations "Map and Matrix show dependencies. Conformance shows violations and gaps. Metrics shows scores and coverage.") reads reports through the DCMS worker.
The active store’s [`kiao-user-config/evaluations.json`](../../../kiao-user-config/evaluations.json "Report paths start at the DCMS root. The table assumes the base checkout is that root.") maps project names to files.

<!-- kiao:diagram
```mermaid
---
config:
  layout: dagre
  htmlLabels: false
  themeCSS: ".edgeLabel rect { opacity: 1 }"
  flowchart: {rankSpacing: 34, nodeSpacing: 26, wrappingWidth: 184}
---
flowchart TD
    remote[("Source main · ci-results/")] --&gt;|Committed reports| pull(["Git pull"])
    pull --&gt;|Nightly files| local[("Local ci-results/")]
    local --&gt;|Nightly report| worker(["DCMS worker"])
    output[("Local dist/")] --&gt;|Local report| worker
    config[("evaluations.json")] --&gt;|Project paths| panel(["Architecture · Evaluations"])
    worker --&gt;|Report and history| panel
    panel --&gt;|Dependencies, scores and coverage| reader[Developer]
```
-->
![Mermaid diagram 10](README.assets/10-mermaid.svg)

| Project | Report | Producer |
| --- | --- | --- |
| **KIAO** | `dist/architecture/report.json` | Conformance |
| **KIAO with tests** | `dist/architecture-with-tests/report.json` | Local Metrics |
| **KIAO — Nightly** (optional) | `ci-results/architecture/report.json` | CI `metrics` job |

**Latest** checks the selected file’s metadata every five seconds. A nightly
result therefore appears only after its report reaches the local checkout. [History](../../../bin/architecture/README.md#visual-inspection-and-history "Each local report directory retains up to ten earlier snapshots.")
reads earlier snapshots. Both views display the [coverage recorded in the selected report](../../../exchange/dashboard/docs/plugins/code-adjacent-architecture/README.md#evaluation-sources "Standalone profiles and nightly summary totals are separate.").

**Current definition** reads `architecture.json` without measurements.
Decisions, constraints and principles come from [Markdown sources](../../../exchange/dashboard/docs/plugins/code-adjacent-architecture/README.md#sources "decisions.json lists folders. constraints.json and principles.json list Markdown registers.").
