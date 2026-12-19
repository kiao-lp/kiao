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
`~/go-sdk/go/bin/go` and `~/sdk/go/bin/go`.

These scripts also clear `GOROOT`, so the selected executable finds its own SDK even when
the shell still points at a removed installation. They use `GOTOOLCHAIN=local` to keep Go
from switching to another toolchain. After a Go security update, **rerun the installer**
and **rebuild the binaries**. A toolchain in the Go module cache does not update these
builds. Rebuild the [Docker build profile](build-profile-image.sh) if you use it.

Run the toolchain regression checks with `node --test bin/go-toolchain.test.mjs`. They use
the real Go executable and temporary installation/profile paths; no root access is needed.

## Develop a catalogued agent

Restore the **editable Git checkout** under `agentic-resources/`. This example restores
Planner-Analyst at the commit pinned in the [resource catalogue](../agentic-resources.json).

```bash
python3 bin/stage-agentic-repositories.py restore --agents --missing-only --name agent-planner-analyst .
```

To test changes directly from these checkouts, set `KIAO_AGENTIC_RESOURCES_PATH` and
`KIAO_AGENTIC_DEPENDENCIES_PATH` to the absolute path of `agentic-resources/` when starting
a local resource manager. Open a new conversation with **Use local draft** to test the agent's
current source. On an instance with separate checkouts, use **New agent → Import** with the
catalogue's Git URL to bring in the same agent identity and release history.

After publishing a new release, sync the source checkout from Git and update the catalogue
pin when the assembly should carry it. [KIAO resource lifecycle](../agentic-resources/skill-kiao-agentic-resources/references/kiao.md)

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
shared build, run `./bin/build-kiao-image.sh`.

The published Git checkout includes the pinned `mcp-kiao` source under `vendor/mcp-kiao/`.
`reference/kiao-mcp` resolves to this copy in the published checkout and to the independent
source repository in the development checkout. The image seeds dependency repositories at the
commits in `agentic-resources.json`, using the declared remotes and local Git bundles.
A catalogue entry with `previousName` moves the existing checkout during restore or seeding.
The move checks the Git origin and, for agents, the published agent ID. It carries local Git
changes and updates local dependency paths and draft overrides. Resolve an occupied
destination before retrying. Preview instance changes with `seed --dry-run`.
See [dependency repository delivery](../agentic-resources/skill-kiao-agentic-resources/references/runtime.md#dependency-repository-delivery).

### When the build cannot restore mcp-kiao

The development checkout needs both a **clean working tree** and the **catalogue commit**.
If Git reports local changes, review the listed files and commit or stash your work,
including untracked files, before retrying.

If your branch is **ahead of the catalogue**, the build prints two Git commands.

1. Run the **first command** to check out the catalogue commit temporarily. Your branch
   keeps its local commits.
2. **Rerun the full build and install command** above.
3. Run the **second command** to return to your branch, even if the build failed.

### Build in an execution profile

Run `./bin/build-profile-image.sh` on the Docker host. It fetches Node and Go dependencies
from the checkout's manifests and prints the SHA-256 image ID. In a System Script profile,
pin that image ID and mount the checkout read-write. The card runs the same `./bin/build-all.sh`
command as the host. It uses the prepared dependencies offline and writes its outputs into the
checkout. Rebuild the profile image and update its pinned ID when the dependency manifests change.
On a development checkout, the preparation command also restores the pinned `mcp-kiao` sources
using the host's Git configuration. [Profile setup](../docs/user-manual/deep-dive/container-profiles.md)

The **Dashboard bundle** is deliberately not shared. Its `VITE_*` values are baked in at build time
and differ per target — an identity provider or none, a service worker or none, which plugin
projects, which public URLs — so no single bundle can serve both. Only the dependency tree,
the expensive half, is shared; each end script runs `npm run build` with its own environment.

A caller assembling its own copy drops its plugin projects in as `VITE_PLUGIN_PATHS`, which the
installed executable passes through to the bundle; the image carries the delivered lot and nothing
else.

The executable connects to the shared agent service through `KIAO_AGENTIC_RESOURCE_MANAGER_URL`
and `KIAO_AGENTIC_RESOURCE_MANAGER_SERVICE_TOKEN`. Dashboard edits its remote Git repositories;
the worker downloads prepared deployments for execution. See the
[executable configuration](../docs/user-manual/deep-dive/kiao-executable.md).

For additional file migration sources, `KIAO_MIGRATIONS_ASSEMBLY` supplies a `sources.json` to the
executable installer. `stage-file-migrations.js` stages the base and additions with stable IDs,
relative paths and shared/local helper dependencies, excluding tests/examples, and replaces stale
scripts. The launcher enables the installed assembly only with `--migrations`; the image stages
only the base assembly and keeps its explicit opt-in. See the [migration contract](../agentic-resources/agent-kiao-developer/.apm/skills/kiao-file-store-migrations/references/contract.md).

`require-build-all.sh` checks the **required files**, the **Git revision** and the
**resource catalogue** recorded by the shared build. Rerun `build-all.sh` after changing
shared sources locally, since uncommitted edits can leave the revision unchanged.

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
   ./bin/build-kiao-image.sh --skip-save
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
