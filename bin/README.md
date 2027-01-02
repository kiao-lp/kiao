---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Scripts

Scripts are intended to be executed from the root directory of the project (./bin/ + script name).

## Prefixes (target activity)

- `local-`: for local execution. Usefull both for development process and local usage.

- `build-`: general building scripts (including reference libraries).

- `push-`: publish an existing local image to a registry.

## Go toolchain

`bin/install-go-toolchain.sh` installs Go 1.27.5 under `/usr/local/go` and puts its `bin` first on
`PATH` for new shells, clearing any inherited `GOROOT`. Rerunning it repairs the shell
configuration even when that Go version is already installed. It verifies the installed Go
before reporting success.

The Go builds, executable installer, local start and e2e stack use `bin/find-go.sh` to select
`/usr/local/go/bin/go` first, so an older Go on `PATH` cannot override it. No shell reload is
needed. When that installation is absent, the lookup falls back to `PATH`, then
`~/go-sdk/go/bin/go` and `~/sdk/go/bin/go`. On GitHub Actions a Go binary selected
by `setup-go` from the runner tool cache takes precedence.

These scripts also clear `GOROOT`, so the selected executable finds its own SDK even when
the shell still points at a removed installation. They use `GOTOOLCHAIN=local` to keep Go
from switching to another toolchain. After a Go security update, **rerun the installer**
and **rebuild the binaries**. A toolchain in the Go module cache does not update these
builds. Rebuild the [Docker build profile](build-profile-image.sh) if you use it.

Run the toolchain regression checks with `node --test bin/go-toolchain.test.mjs`. They use
the real Go executable and temporary installation/profile paths; no root access is needed.

## Develop a catalogued agent

The [catalogue](../agentic-resources.json) locates packages by path relative to itself.
Edit the source package and declare dependencies relative to its `apm.yml`. For instance,
[Planner-Analyst](../agentic-resources/agent-planner-analyst/apm.yml) uses `../skill-hybridflow`.

1. Stage the source and catalogue edits in Git.
2. Run `python3 bin/agentic-resources.py lock .`. It uses the staged tree, including newly
   added files. Review and stage the resulting agent locks. Commit them with the edits.
3. Run `python3 bin/agentic-resources.py stage /tmp/kiao-snapshot .` with a fresh destination.
   The script reads **HEAD**, verifies frozen installation and writes the manager's catalogue,
   sources and execution packages together. An outdated lock fails the command.

Pass every project directory in the assembly to both commands. They share one Git root.
[Resource lifecycle](../agentic-resources/skill-kiao-agentic-resources/references/kiao.md)

When updating Playwright MCP, install the matching browser as the worker account, using its
browser cache. Substitute the version pinned in the [Playwright MCP manifest](../agentic-resources/mcp-playwright/apm.yml).

```bash
PLAYWRIGHT_SKIP_BROWSER_GC=1 npx --yes '@playwright/mcp@<version>' install-browser chrome-for-testing
```

`PLAYWRIGHT_SKIP_BROWSER_GC` keeps the browser revisions used by earlier publications.
Call `browser_navigate` on the worker to verify that the new version launches its browser.

### Deploy the KIAO Developer architecture

Run [`./bin/deploy-architecture.sh`](deploy-architecture.sh) after updating `principles.md`,
`constraints.md` or `structure.md` in the base `architecture/` directory. The script writes
`kiao-<name>.instructions.md` in the
[agent's instructions](../agentic-resources/agent-kiao-developer/.apm/instructions/).
The `Principles` section starts each principle with `P-NN — statement`, then includes
its remaining paragraphs and lists. Two newline characters separate consecutive
principles. The `Constraints` section uses `C-NNN — statement` with the first paragraph
under each constraint's heading. A single newline separates consecutive constraints.
The script copies structure byte for byte.

KIAO Developer uses these instructions in **new conversations**. Existing conversations keep
their original publication.

If the generated instructions match the current files, the script exits immediately.
Otherwise it builds a **patch release** in a temporary Git worktree. It reads the three
documents from the working directory and the agent from **HEAD**. After checking the frozen
APM install, it advances the current branch with the instructions, version and agent lock.
It pushes that branch, including earlier local commits, and publishes the snapshot under
`dist/agentic-snapshots/<commit>`.
Use the printed `KIAO_AGENTIC_SNAPSHOT` path when starting the resource manager.

- Use **`--no-git-push`** to keep Git commits local while publishing the agent.
- Set `KIAO_AGENTIC_EXTRA_PROJECT` to include a second catalogue in the same repository.
- Use **`--publish-with PROGRAM`** for a running installation. The executable receives the
  verified snapshot directory as its only argument. It must complete delivery before it
  exits because the script removes this temporary directory.
- If push or delivery fails after the commit, repeat the command with **`--retry`**
  while the release is still at HEAD. This keeps the same version and commit.

Run `python3 bin/deploy-architecture.test.py` to exercise the release with a local Git remote.

## Nx and Conformance

Run these commands from the **base Git checkout** with Node.js 24 LTS, npm, Git,
Python 3.11+ and Go 1.27.5+. The [tool manifest](../package.json) and
[lockfile](../package-lock.json) pin the local CLI. The application packages keep
their own npm installs and lockfiles.

| Operation | Command |
| --- | --- |
| Install or refresh build tools | `npm ci` |
| List projects | `./bin/nx.sh show projects` |
| Run all project `build` targets without preparing a delivery | `./bin/nx.sh run-many -t build` |
| Build one Go service | `./bin/nx.sh run worker:build` |
| Build the reference packages in order | `./bin/build-reference.sh` |
| Run Conformance without applying fixes | `npm run conformance` |
| Measure [test coverage](architecture/README.md#test-coverage) for standalone suites or changed code | `npm run coverage` or `npm run coverage -- --diff` |
| Publish the dependency report with test coverage | `npm run metrics` |
| Record [Playwright coverage](architecture/README.md#playwright-coverage) on temporary data | `npm run coverage:e2e -- tests/dashboard/epub-reader.spec.ts` |
| Run [source security checks](security/README.md) | `npm run --silent security` |
| Verify a [published revision](ci/README.md) on GitHub | Dispatch `verify.yml` with the full commit ID of `main` |
| Inspect the resolved configuration | `npm run conformance -- --printConfig` |
| Prepare the shared delivery artefacts | `./bin/build-all.sh` or `npm run build` |
| Check the build scripts | `node --test bin/nx-build.test.mjs bin/go-toolchain.test.mjs bin/push-kiao-image.test.mjs` |

[The launcher](nx.sh) installs missing build tools on first use. Run `npm ci` after
a tooling lockfile change. `npm run nx -- <arguments>` calls the same launcher.
The workspace uses a local cache and runs without Nx Cloud.

**Conformance** reads the [workspace configuration](../nx.json), checks C-020 and writes
`dist/conformance-result.json`. The [dependency checks](architecture/README.md) explain
the enforced boundaries, coverage warnings and indicators in `dist/architecture/report.json`
and `dist/architecture/plan.md`. Use `npm run test:architecture` for the extractor and policy tests.

### Dashboard builds

| Command | Result in `exchange/dashboard/build/` |
| --- | --- |
| `./bin/nx.sh run dashboard:build:image` | Bundled plugins, no login, service worker |
| `./bin/nx.sh run dashboard:build:executable` | Bundled and caller-supplied plugins, no login, no service worker |
| `./bin/nx.sh run dashboard:build` | The caller's Vite settings, with login and service worker by default |

Each invocation prepares `kiao-style`, `kiao-worker` and Dashboard dependencies, then runs
the existing npm build, including type checks, assembly checks and licence staging.
The [Dashboard targets](../exchange/dashboard/project.json) share one output directory.
**Run variants in sequence.** A new bundle replaces the previous one. A caller can set
`VITE_PLUGINS` to select IDs and `VITE_PLUGIN_PATHS` to supply external projects.
The image clears external paths. Pass absolute paths for projects outside the checkout.

### Reuse and provenance

[The shared task](../project.json) orders the native build commands. To see the task
graph without building, run `./bin/nx.sh run kiao:shared --graph=stdout`. The
[reference target](../reference/project.json) uses `reference/kiao-mcp` in the source
checkout. Build prerequisites in `dependsOn` express execution order only.

- **Nx caches** the compiled `dist/` trees of `kiao-style` and `kiao-worker` in
  `.nx/cache/`. Their inputs include project sources, manifests, locks, Node.js,
  platform, architecture, npm and `NODE_ENV`. Set `NX_SKIP_NX_CACHE=true` to rebuild.
- **Every run** installs package dependencies as needed. Go uses its native build cache
  and records Git metadata. Nx
  runs its build, tests, packaging and both entrypoint checks on each shared build.
  Dashboard bundles also run uncached so that injected values and edits at unchanged
  external paths take effect.
- **Only `build-all.sh` prepares a delivery.** It invalidates the previous stamp,
  restores the development MCP pin, runs Conformance and invokes the shared task.
  It records `dist/kiao-build-revision` on success for the same Git revision and
  catalogue. Individual targets cannot issue a stamp. Run the shared build again
  after local edits, which can leave the Git revision unchanged.

## The shared build stage

`bin/build-all.sh` builds, **once**, everything the two kiao end scripts have in common:

| | `build-kiao-image.sh` | `install-kiao-executable.sh` |
|---|---|---|
| reference libraries | ✔ | ✔ |
| Dashboard dependency tree | ✔ | ✔ |
| worker, linux/amd64 | ✔ | — (native to this machine) |
| agentic-resource-manager, linux/amd64 | ✔ | — (shared service) |
| hybridflow-store, linux/amd64 | ✔ | — (native to this machine) |
| staged `kiao-mcp` bundle | ✔ | ✔ |

Run the **shared build** first. Each delivery script checks its inputs with
`bin/require-build-all.sh` and builds only the parts specific to its target.

```bash
./bin/build-all.sh && ./bin/install-kiao-executable.sh
kiao --version
```

With `&&`, a **failed build** leaves the installed executable unchanged. The installer
prints **Installed kiao** and the version on success. To build the image from the same
shared build, run `./bin/build-kiao-image.sh`. Docker checks the registry for the current
`alpine:3.24` image on every build and can reuse cached steps when the base stays the same.
Alpine 3.24 supplies PostgreSQL 16 for existing board volumes. Alpine 3.25 drops those
packages. Moving to a newer PostgreSQL major version requires migrating the existing volumes.

The relative link `reference/kiao-mcp` points to `agentic-resources/mcp-kiao` in every checkout.
When changing the server, rebuild the affected `runtime/server.mjs` files and update the
package lock digest in [Hybridflow build metadata](../agentic-resources/mcp-hybridflow/kiao.build.json).
The image stages the [committed packages](../docs/solution-design/agentic-resources.md#catalogue-delivery)
before Docker starts.

### Build in an execution profile

Run `./bin/build-profile-image.sh` on the Docker host. It fetches Node and Go dependencies
from the checkout's manifests, including the Nx tooling lockfile, and prints the SHA-256
image ID. In a System Script profile, pin that image ID and mount the checkout read-write. The card runs the same `./bin/build-all.sh`
command as the host. It uses the prepared dependencies offline and writes its outputs into the
checkout. Rebuild the profile image and update its pinned ID when the dependency manifests change.
[Profile setup](../docs/user-manual/deep-dive/container-profiles.md)

### Delivery inputs

After checking the shared build, delivery scripts select a [Dashboard variant](#dashboard-builds)
with `--excludeTaskDependencies` to reuse the prepared dependency tree. The executable installer
also runs the three `native` targets for the host and installation path. Its `--skip-spa`
option copies the existing Dashboard bundle unchanged. Use it only when that bundle already
matches the intended assembly.

The executable connects to the shared agent service through `KIAO_AGENTIC_RESOURCE_MANAGER_URL`
and `KIAO_AGENTIC_RESOURCE_MANAGER_SERVICE_TOKEN`. Dashboard edits its remote Git repositories;
the worker downloads prepared deployments for execution. See the
[executable configuration](../docs/user-manual/deep-dive/kiao-executable.md).

For additional file migration sources, `KIAO_MIGRATIONS_ASSEMBLY` supplies a `sources.json` to the
executable installer. `stage-file-migrations.js` stages the base and additions with stable IDs,
relative paths and shared/local helper dependencies, excluding tests/examples, and replaces stale
scripts. The launcher enables the installed assembly only with `--migrations`; the image stages
only the base assembly and keeps its explicit opt-in. See the [migration contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/migrations.md).

`require-build-all.sh` checks the **required files**, the **Git revision** and the
**resource catalogue** recorded by the shared build. See [reuse and provenance](#reuse-and-provenance).

## Test a derived image

Run `./bin/test-derived-image.sh` after building or loading `kiao:latest`. Pass another
local image reference as the first argument to test that build. Docker needs access to
the Alpine package repository when building the [example](docker/derived-image/Dockerfile).

The test starts Kiao and its [derived image](../docs/user-manual/deep-dive/kiao-docker.md#build-a-derived-image)
in turn, with **networking disabled** and the same three temporary volumes. It checks
Dashboard health, runs the added script on a project from the first container and verifies
both catalogues through the worker API. It removes the test containers, volumes and derived
image on exit.

## Publish the Docker image to GitHub

`bin/push-kiao-image.sh` publishes an existing local image to GitHub Container Registry
(GHCR). On the host it uses Docker's saved registry credentials. In an execution profile it
requests a push for the exact destination tag through the worker's `ghcr-push` channel.
In the examples below, replace `owner` with the lowercase GitHub account or organization that
will own the image. [Profile setup](../docs/user-manual/deep-dive/container-profiles.md)

### Configure GitHub and authenticate

1. Create a **personal access token (classic)** with `write:packages` using
   [GitHub's token creation page](https://github.com/settings/tokens/new?scopes=write:packages).
   A `repo` scope is unnecessary. Your GitHub account must be allowed to publish packages to the
   selected namespace. If the organization requires SSO, authorize the token for it.
2. Sign in to GHCR on the build machine:

   ```bash
   docker login ghcr.io -u YOUR_GITHUB_LOGIN
   ```

   Paste the token at the password prompt. Docker saves the credentials for subsequent pushes;
   the login is your personal GitHub account even when publishing to an organization.
3. Build and publish the image:

   ```bash
   ./bin/build-all.sh
   ./bin/build-kiao-image.sh --refresh-packages --skip-save
   ./bin/push-kiao-image.sh --repository ghcr.io/owner/kiao
   ```

4. After the first push, open the owner's **Packages** tab on GitHub, then the **kiao** package.
   Use **Connect repository** to associate it with the source repository.
5. Keep images with internal tools **private**. For public distribution, use
   **Package settings → Change visibility → Public**. New packages default to private,
   including those associated with a public repository. For an organization, its package
   policies must allow public packages.

Users can download a public image without signing in.

```bash
docker pull ghcr.io/owner/kiao:latest
```

Use `ghcr.io/owner/kiao:latest` in place of `kiao:latest` in the
[container examples](../docs/user-manual/deep-dive/kiao-docker.md).

### Tags and an existing build

On the host, the source defaults to `kiao:latest`. Use `--image` to select another local
image. The script reads the image ID and the Git revision recorded at build time, so a
loaded archive keeps its version even when the checkout changes.

By default the host pushes **two tags** for that image, in order.

1. **`git-<revision>-<image>`** uses the first 12 hexadecimal digits of the
   `org.opencontainers.image.revision` label and the first 12 of the Docker image ID.
   For example, `git-0123456789ab-fedcba987654` distinguishes a build from another
   with different preinstalled tools at the same revision. Images without a valid Git
   revision use `image-<image>`.
2. **`latest`** advances only after the version push succeeds.

Copy the versioned reference from the push output to [build a derived image](../docs/user-manual/deep-dive/kiao-docker.md#build-a-derived-image).
An explicit `--tag` **replaces both defaults**. Repeat it to specify the full sequence.

```bash
./bin/push-kiao-image.sh --repository ghcr.io/owner/kiao \
    --tag v1.0.0 --tag latest
```

In an [execution profile](../docs/user-manual/deep-dive/container-profiles.md#publish-a-docker-image-to-ghcr),
the default remains `latest` alone. Prepare and grant each destination tag on the worker
before requesting it with `--tag`.

Tags can be reassigned. Keep version tags fixed and use a registry digest when you need
to pin exact content. A failed push stops the script. Earlier pushes and local tags remain.

Use `--refresh-packages` for images you publish, including security rebuilds at the current
source revision. It disables Docker's build cache so the distribution upgrade and package
installations run even when the base image is identical. Check the installed revisions and
renderer in the resulting image before publishing it with the versioned-tag workflow.

For GitHub Actions, authenticate with the workflow's `GITHUB_TOKEN` and grant `contents: read`
and `packages: write`. Build and run this script in the public source repository; a private
development checkout is not needed by the runner. If a package was created locally, connect it
to the public repository and grant that repository access under **Manage Actions access** before
using its `GITHUB_TOKEN`.

Reference: [GHCR authentication and publishing](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry),
[package visibility and access](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility),
[connecting a repository](https://docs.github.com/en/packages/learn-github-packages/connecting-a-repository-to-a-package).

Run the publication checks with `node --test bin/push-kiao-image.test.mjs`; Docker is mocked and
no image is pushed.

## Postfixes (function)

- `-start-kiao.sh`: start kiao locally with the worker, Dashboard and the boards. Set
  `KIAO_WORKER_DCMS_ROOT` to select the DCMS root, or use the startup prompt.

- `-test-e2e.sh`: runs the end-to-end tests — a thin call to `e2e/bin/run-tests.sh`, which is
  where the suite's own arguments, its budget and its summary are documented. It reaps a previous
  interrupted run before starting, and always ends with a report rather than being left running.

- `-build-all.sh`: the shared build stage above — run it before either of the two end scripts.

- `-require-build-all.sh`: what those two call to check that it was; not run by hand.

- `-build-kiao-image.sh`: builds the single-container kiao image (Dashboard SPA +
  worker + hybridflow-store + PostgreSQL + PlantUML server) used to run the e2e suite
  on Windows with Docker, and to run KIAO there, with no server behind it. It ships neither a
  development toolchain nor a harness CLI: a JDK, a `claude`, a `codex` and anything else of
  that kind is installed into a container from **Extensions and Components** and kept on a volume, so
  the image stays what it is. `--preinstall claude-cli` bakes one in anyway. See
  docs/user-manual/deep-dive/kiao-docker.md.

- `-push-kiao-image.sh` publishes an existing local image to GHCR.
  [Default and explicit tags](#tags-and-an-existing-build)

- `-install-kiao-executable.sh`: builds KIAO and installs it as a `kiao` executable on this
  machine — no Docker. `kiao <folder>` then serves that folder on the next free ports and
  opens a browser on it, one instance per folder. See docs/user-manual/deep-dive/kiao-executable.md.

- `-migrate-to-worker.sh`: rewrites this machine's `~/.config/kiao/config.env` after the
  files-service -> worker rename (`KIAO_FILES_SERVICE_*` keys become `KIAO_WORKER_*`), and
  reports a still-installed or still-running old binary. Called by the installer and the local
  start script, so it runs wherever the machine is touched; idempotent, and runnable by hand.
