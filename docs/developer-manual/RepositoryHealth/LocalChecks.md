---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Local checks

[Repository health](README.md) covers the verdicts and CI reports.
These commands use the **base checkout root** unless a module is named.
Results stay on the development machine.

## Tests

| Scope | Entry point | Result |
| --- | --- | --- |
| [Go services](../../../operation/worker/docs/README.md#build-and-checks) | `go test ./...` or `go test ./<package>/` in the module | Package and test outcomes in the terminal |
| [Dashboard](../../../exchange/dashboard/docs/testing.md) | `npm --prefix exchange/dashboard test` | Vitest results in the terminal |
| [Manual interaction](../../../AGENTS.md#running-the-stack) | `(cd e2e && bash bin/start-env.sh)` | Temporary Dashboard, worker and resource manager |
| [Browser scenarios](../../../AGENTS.md#e2e-tests-playwright) | `./bin/test-e2e.sh` | `log/e2e-summary.txt` and `log/e2e-results.json` |
| [Board storage](../../../operation/hybridflow-store/docs/README.md#tests) | `npm run coverage -- --component hybridflow-store` | Store tests with temporary PostgreSQL when local Docker is available |
| [Board scenarios](../../../bin/architecture/README.md#playwright-coverage) | `npm run coverage:e2e -- --hybridflow` | Browser coverage with a temporary board store and PostgreSQL |

## Measurements

| Scope | Entry point | Output |
| --- | --- | --- |
| [Changed production code](../../../bin/architecture/README.md#test-coverage "The comparison defaults to HEAD. --base REV selects another commit.") | `npm run coverage -- --diff --uncovered` | `dist/coverage/selection.json` |
| Go and Vitest | `npm run coverage` | `dist/coverage/coverage.json` |
| [Playwright](../../../bin/architecture/README.md#playwright-coverage) | `npm run coverage:e2e` | `dist/coverage/playwright.json` |
| [Dependency rules](../../../architecture.json) | `npm run conformance` | `dist/conformance-result.json` and `dist/architecture/` |
| Dependencies and test coverage | `npm run metrics` | `dist/architecture-with-tests/` |

The [browser profile import](../../../bin/architecture/README.md#playwright-coverage "npm run metrics -- --read --playwright dist/coverage/playwright.json")
combines matching profiles in `dist/coverage/with-playwright.json` and updates the
[Architecture panel’s combined report](README.md#architecture-panel).

## Security, tooling and builds

| Scope | Entry point | Result |
| --- | --- | --- |
| [Staged changes](../../../bin/security/pre-commit "Exit 1 signals a blocking Gitleaks match. Exit 2 signals a failed Gitleaks check.") | `./bin/security/pre-commit --check` | Redacted Gitleaks matches and source size warnings |
| [Security inventory](../../../bin/security/README.md#verify-coverage) | `python3 -B bin/security --inventory` | JSON list of inputs and omissions |
| [Source scan](../../../bin/security/README.md) | `python3 -B bin/security` | JSON findings and scanner errors |
| Dependency and coverage tools | `npm run test:architecture` | Test outcomes |
| CI runner | `python3 -B -m unittest discover -s bin/ci` | Test outcomes |
| Build and browser scripts | `node --test bin/*.test.mjs e2e/bin/*.test.mjs` | Test outcomes |
| Document migrations | `node --test migrations/test/*.test.js` | Test outcomes |
| Agent packages | `python3 -B bin/agentic-resources.test.py` | Test outcomes |
| [Shared build](../../../bin/README.md#the-shared-build-stage) | `./bin/build-all.sh` | Shared artifacts and revision stamp |
| [Docker image](../../../bin/ci/README.md#image-checks) | `./bin/build-kiao-image.sh --skip-save` | Local image |
| [Derived image](../../../bin/README.md#test-a-derived-image) | `./bin/test-derived-image.sh` | Startup and volume checks |
| [Worker state](../../../e2e/bin/test-worker-state.sh) | `./e2e/bin/test-worker-state.sh` | Migration and restart checks |
