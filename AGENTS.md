---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# AGENTS.md

Guidance for coding agents working on the base KIAO distribution.
Guidance for the Claude Code harness lives in [CLAUDE.md](CLAUDE.md).

Links in this tree's entry files are relative, so they resolve whether the tree is opened alone
or as part of the monorepo.

KIAO-authored material in this tree uses [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0). Preserve third-party licenses and attribution notices.

## Project overview

Use **DCMS** for document and content management and **Hybridflow** for agentic
workflow management. Both features span [multiple containers](docs/solution-design/containers.md).
Use **kiao** for the shared deliverable, including the Docker image and the executable.

The [DCMS document store](agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/document-store.md#document-et-contenu) defines **document**
as an identifiable, persisted information artifact, created, received, assembled or manipulated.
This is the encompassing term for managed information in operational and technical prose.
**Content** is an identifiable, structured information unit intended for publication or
distribution. Product presentations can spell out the uses: document collections, source code
repositories or knowledge bases.

For Hybridflow terms, see [boards, flow nodes and working directories](agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md)
and [agents and harnesses](agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/harnesses.md).

Write document references that resolve from the DCMS root as **DCMS links**. Use
`dcmsLinkOf` and `storePathOf` from `kiao-worker/utils` to convert between DCMS links
and file API paths. The [path and link reference](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/document-store.md#dcms-link)
distinguishes those forms from document-relative Markdown links and Dashboard URLs.

The containers keep their own names: a change to the SPA is `feat(dashboard): …`, a change
to the Go file and turn backend is `feat(worker): …`, a change to hybridflow-store is
`feat(hybridflow-store): …`. `dcms` is the scope for what spans the DCMS halves (Dashboard
file views + the files service); `hybridflow` for what spans the hybridflow parts;
`kiao` for what spans DCMS and hybridflow — the deliverable as a whole.

## This tree never points outside itself

No path, no hostname, no personal name, no default that only makes sense on one person's machine:

- a secured Dashboard names its realm at build time (`VITE_OIDC_AUTHORITY`); the fallback is a
  loopback placeholder;
- a prod worker requires its issuer and JWKS URIs (`KIAO_KEYCLOAK_ISSUER_URI`,
  `KIAO_KEYCLOAK_JWK_SET_URI`) and refuses to start without them;
- example hosts are `example.com`;
- dropped-in plugin projects arrive as `VITE_PLUGIN_PATHS` from outside the tree; this tree
  carries the delivered lot and nothing else.

## Build commands

**Default to tests scoped to the change**: select the affected Go package, Vitest file or
directory, or Playwright spec. Run a full suite only when the change spans that suite or
targeted results leave a concrete concern to investigate. Documentation-only changes need
a diff/rendering review, not a test suite.

### Prerequisites

- Go 1.27.5+ (worker, hybridflow-store, agentic-resource-manager, launcher)
- Node.js 24 LTS with npm (reference packages, Dashboard, e2e)
- Git and Python 3.11+ with venv for image staging and the local stack. The image, local
  resource manager and e2e runner use `apmVersion` from the [resource catalogue](agentic-resources.json).
- Docker (the `kiao` image, the local PostgreSQL)

### Nx and Conformance

Use `npm ci` at the checkout root for the pinned build tools. Run `npm run conformance`
to check [dependency boundaries](bin/architecture/README.md) and regenerate the report and plan.
Inspect partial coverage even on exit 0.
For [changed-code coverage](bin/architecture/README.md#test-coverage) use
`npm run coverage -- --diff --uncovered`. Use `npm run metrics` for the full
Architecture evaluation with tests. Neither command needs a running stack.
Inspect `npm run coverage -- --read --component ID --uncovered` before adding tests.
[Browser coverage](bin/architecture/README.md#playwright-coverage) uses a separate
temporary stack and enters a measurement only with `--playwright PATH`.
Use `./bin/nx.sh show projects` and `./bin/nx.sh run worker:build` for individual projects.
See [Nx commands, Dashboard variants and cache inputs](bin/README.md#nx-and-conformance).

### Shared build

Run `./bin/build-reference.sh` for the reference libraries. Before building the image
or installing the executable, run `./bin/build-all.sh` once. Each target builds its own
Dashboard bundle because the `VITE_*` settings differ.
[Build order and delivery inputs](bin/README.md#the-shared-build-stage)

### Backend services

```bash
# From a Go service directory
cd operation/worker
go build ./...
go test ./internal/files/  # affected package; replace files with the package changed
go test ./...             # full suite — only when justified by the scope
```

Use `go test ./internal/<pkg>/` for one package; add `...` after its trailing slash only
when its subpackages are also affected.

### Frontend (Dashboard — React/Vite)

```bash
cd exchange/dashboard && npm install && npm start
npm run build   # production build
npx vitest run src/plugins/code-edit/index.test.tsx  # replace with the affected test path
npm run test    # full Vitest suite — only when justified by the scope
```

Use `npx vitest run <path>` with the affected test file or directory.

### Running the stack

```bash
# Throwaway stack on temp data — the way to verify a change end-to-end.
# Dashboard, worker and agentic-resource-manager, no config and no Docker needed.
cd e2e && bash bin/start-env.sh

# kiao on a folder, on fixed local ports (config/local/.env-local).
./bin/local-start-kiao.sh

# kiao as an installed executable, on any folder — one instance per folder
# (./bin/install-kiao-executable.sh; docs/user-manual/deep-dive/kiao-executable.md).
kiao ~/some/project
```

See [kiao-verify](agentic-resources/agent-kiao-developer/.apm/skills/kiao-verify/SKILL.md) for ports and readiness checks.

### E2E tests (Playwright)

```bash
cd e2e
npm install
bin/run-tests.sh tests/dashboard/file-search.spec.ts  # affected spec (auto-starts the stacks)
E2E_SHARDS=1 bin/run-tests.sh tests/dashboard/file-search.spec.ts  # debug one spec with one worker
bin/run-tests.sh                              # full suite — only when justified by the scope
```

`npm test` and `./bin/test-e2e.sh` are the same script. **Run the suite through it and not through
`playwright test`**: it always terminates (a `globalTimeout` inside, a `timeout` outside), reports
the counts and failures, and reaps a previous interrupted run first (marked `KIAO_E2E=1`, so a
developer's own stack is never caught by mistake).

```bash
bin/run-tests.sh --detach   # start it; it survives the terminal, the session, the agent
bin/run-tests.sh --status   # the verdict, or how far it has got — instant, from anywhere, later
bin/run-tests.sh --wait     # block until the running one finishes
```

Each Playwright worker has its own stack. Import `test`, `expect` and `workerApi()`
from [the harness](e2e/tests/harness.ts). Never hard-code a port in a spec.

### Development and test logs

- **`bin/local-start-kiao.sh`** sends service output to the calling terminal.
- **`e2e/bin/start-env.sh`** writes `worker-<tag>.log`, `dashboard-<tag>.log` and
  `agentic-<tag>.log` to `log/` at the base checkout root. The tag defaults to `shard-<n>`
  and `E2E_LOG_TAG` overrides it.
- **`e2e/bin/run-tests.sh`** writes Playwright output to `log/e2e-run.log` and captures the
  runner's output in `log/e2e-runner.log` when started with `--detach`.

## Architecture and solution design

Before and during development, keep `/architecture/` closed, even when a link or
skill points there. Apply KIAO Developer's supplied principles, constraints and
structure. Other readers can use the [instruction files](agentic-resources/agent-kiao-developer/.apm/instructions/).
Use the [design index](docs/solution-design/README.md) and
[software design](agentic-resources/agent-developer/.apm/skills/software-design/SKILL.md)
for implementation and review.

Maintain the technical guides and indexes with the change. Follow the
[documentation rules](agentic-resources/agent-developer/.apm/skills/code-adjacent-documentation/SKILL.md)
and [KIAO placement rules](agentic-resources/agent-kiao-developer/.apm/skills/kiao-documentation/SKILL.md).
Reserve any necessary architecture updates for the final review **after all
development and checks**.

### Document scope and migrations

Consult the [document store reference](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/document-store.md) for DCMS roots and
`.kiao-files`. Read the [file-store migration contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/migrations.md)
before writing or staging a migration.

### Skills

Use [KIAO Developer guidance](agentic-resources/agent-kiao-developer/.apm/instructions/kiao-developer-guidance.instructions.md)
and [shared Developer guidance](agentic-resources/agent-developer/.apm/instructions/developer-guidance.instructions.md)
to select skills. Each agent's APM publication supplies its skills.
Edit the sources in `agentic-resources/`. Prefix KIAO-specific skills with `kiao-`.

The [resource catalogue](agentic-resources.json) gives each package's relative path.
Stage source changes and [refresh locks](bin/README.md#develop-a-catalogued-agent) before
committing. Delivery verifies the locked packages at that commit.

## Installation ownership

Apply [KIAO's shared access contract](/docs/solution-design/protocol.md)
when changing identity, permissions or filesystem boundaries.

## Branching

Commit directly on the current branch — including `main`. Never create a branch on your own
initiative. If a branch is wanted, it will be asked for explicitly.

## Commit style

Follow Conventional Commits: `type(scope): description`

- **Types**: `feat`, `fix`, `refactor`, `docs`, `chore`, `build`, `e2e`
- **Scope**: kebab-case component name — `dashboard`, `worker`, `markdown-edit`, etc.
  Multiple scopes: `feat(dashboard,worker): ...`, or `dcms` for a change that spans the DCMS
  halves, `hybridflow` for one that spans the hybridflow parts, `kiao` for one that spans
  DCMS and hybridflow
- **Description**: short, lowercase, no trailing period, no capital letter
- **No `Co-Authored-By` trailer** — never add it

Keep the whole message short and focused on what is delivered — the subject line alone
for most commits.

## Configuration

Local ports live in `config/local/.env-local` (range 482xx–483xx). Keep local ports below 49152 —
the Windows ephemeral pool starts there, and WSL2 intermittently steals anything above it.

The end-to-end tests use a throwaway stack that takes its ports and data from `e2e/`.
