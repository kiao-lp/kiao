---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Docker image

[User manual](../README.md) · [Quick guide: components and installation](../quick-guide/components-and-installation.md) · [Executable](kiao-executable.md)

- [Build or load the image](#build-or-load-the-image) and [run it](#run-it)
- [Build a derived image](#build-a-derived-image) with your own tools and scripts
- [Move worker state](#first-start-with-external-state-on-a-vps) and [connect Docker Engine](#connect-the-worker-to-docker-engine-on-linux)
- [Configure boards](#boards), [APM resources](#apm-resources) and [harness sign-in](#signing-in)
- [Install development tools](#development-tools) and [set environment variables](#configuration)
- [Read logs](#logs) and [troubleshoot](#troubleshooting)

The `kiao` Docker image runs Dashboard, worker, agentic-resource-manager, hybridflow-store,
PostgreSQL and the PlantUML renderer in one container. It includes DCMS for document
management, hybridflow for boards and agents, the `kiao-mcp` servers and the toolbox.

Use **Extensions and Components** to install or remove harness CLIs. See [The harness CLIs](#the-harness-clis).
This page details installation, persistent data and
configuration, including [development tools](#development-tools) installed in a running
container.

## Build or load the image

Install and start Docker on the machine running Kiao. [Docker Desktop for Windows](https://docs.docker.com/desktop/setup/install/windows-install/) · [Docker Desktop for macOS](https://docs.docker.com/desktop/setup/install/mac-install/) · [Docker Engine for Linux](https://docs.docker.com/engine/install/)

Use `ghcr.io/kiao-lp/kiao:latest` to follow updates. To select a specific build, replace
`latest` with its [version tag](../../../bin/README.md#tags-and-an-existing-build).
On Apple Silicon, Docker Desktop runs the `linux/amd64` image through emulation.
Load a local archive with `docker load -i dist/kiao-image.tar.gz`.

Building from the Kiao source checkout requires Linux or WSL, Git, Go 1.27.5+, Node.js 24 LTS
with npm, Python 3.11+, Docker and network access for dependencies. Run these commands from the
directory containing `bin/`.

```bash
./bin/build-all.sh
./bin/build-kiao-image.sh
```

[`bin/build-all.sh`](../../../bin/build-all.sh) builds the shared prerequisites;
[`bin/build-kiao-image.sh`](../../../bin/build-kiao-image.sh) then builds `kiao:latest`
and saves `dist/kiao-image.tar.gz`. See the script's header for build flags and
[`bin/README.md`](../../../bin/README.md) for the build stages.

The image supplies its own Alpine Node.js. Every build checks its version and Zstandard
support with the same check Pi runs at launch, including images where Pi will be installed later.
With `--preinstall pi-cli`, the build host's npm stages the portable package; the image's Node
checks the staged Pi executable.

### Update an existing container

In **Extensions and Components**, **In the KIAO image** identifies a runtime supplied by the
container image. The row shows the detected version and, for an Alpine package, the full package
revision. Image releases carry security updates to bundled runtimes such as Graphviz and Node.js.

1. Pull the corrected image in your Docker deployment tool, or **load** the updated archive if
   you install from a file. From the Docker CLI, pull with
   `docker pull --platform linux/amd64 ghcr.io/kiao-lp/kiao:latest`, or select the reference
   announced with the security release.
2. **Record your launch settings and back up your data.** Use your original launch command or
   `docker inspect --format '{{json .Mounts}}' kiao` to recover the mount sources and targets.
   Keep the DCMS, worker state, PostgreSQL and development mounts, along with your ports and
   environment settings. Keep any named or anonymous volume attached under its existing name.
3. **Recreate the container** so it uses the new image and launch settings. With the Docker CLI,
   run `docker stop kiao` and `docker rename kiao kiao-before-update`. Then run your launch
   command with the original name, existing mounts and selected image. To enable profiles at
   the same time, include the [Linux Docker options](#connect-the-worker-to-docker-engine-on-linux).
   With Compose, update the service settings and run `docker compose up -d --force-recreate`.
4. **Verify the replacement** in Dashboard. Check your documents, boards and existing profiles,
   then select **Re-read** in **Extensions and Components**. After verifying a CLI replacement,
   remove the stopped container with `docker rm kiao-before-update` to retain its volumes.

For an image you maintain, rebuild it from the corrected base and run the same replacement.
[Move worker state on a VPS](#first-start-with-external-state-on-a-vps) · [Publish an image](../../../bin/README.md)

## Build a derived image

Use a **derived image** to ship the same tools with every installation. The
[example Dockerfile](../../../bin/docker/derived-image/Dockerfile) installs GNU Make,
adds a [project-check command](../../../bin/docker/derived-image/scripts/project-check)
and keeps Kiao's startup script and health check. Only Docker is needed to build it.

From the Kiao checkout, run the following command. The build downloads Make from Alpine.

```bash
docker build --platform linux/amd64 -t kiao-work:local bin/docker/derived-image
```

[Run the container](#run-it) with `kiao-work:local` as the image. For a project in
`/data/project` with a `check` target in its Makefile, run `docker exec kiao project-check /data/project`.
**Extensions and Components** lists GNU Make through the
[example catalogue](../../../bin/docker/derived-image/catalog/project.json).

To maintain your own version, copy [the example directory](../../../bin/docker/derived-image)
into a private repository and build from there with `.` as the build context.

- **Tools and scripts.** Use Alpine packages or Linux amd64 binaries compatible with musl.
  Install scripts in `/usr/local/bin`. An existing volume hides files added to the image
  under `/opt/kiao/dev`, and its `bin/` takes precedence on `PATH`.
- **Optional catalogue.** Add a JSON file with unique component IDs alongside
  `/opt/kiao/catalog/pub.json`. The `detect` recipe reports a preinstalled command.
  The example refreshes the image inventory after adding Make so its row links to the image update guide.
- **Credentials.** Supply keys and tokens at runtime. Keep them out of the build context.
  [SSH keys and private registries](#ssh-keys-and-private-registries)

The example follows `latest`. To **choose a base**, pass the full image reference with
`--build-arg KIAO_IMAGE=...` or set the `ARG KIAO_IMAGE` default in your Dockerfile.
Use `kiao:latest` for a local build, the versioned reference from the publication output
for a particular release, or `ghcr.io/kiao-lp/kiao@sha256:<digest>` to pin the exact image.
After changing the base, [test the example with existing volumes](../../../bin/README.md#test-a-derived-image).

## Run it

Use the [quick guide command](../quick-guide/components-and-installation.md#install-the-docker-image)
with **named Docker volumes** on Windows, macOS and Linux. For a local build or archive, replace the
image name with `kiao:latest`.

The image includes the **Docker client**. The standard launch leaves the host engine disconnected
from the worker. To run [execution profiles](container-profiles.md) on Linux, use the
[launch settings for Docker Engine](#connect-the-worker-to-docker-engine-on-linux).

Add any of these options before the image name.

| Option | Effect |
|---|---|
| `-p 127.0.0.1:48303:18080` | Expose the worker API directly on localhost. |
| `-e KIAO_WORKER_MIGRATIONS_PATH=/opt/kiao/migrations` | Enable file-store migrations at startup. See [Persistent data](#persistent-data). |
| `-e KIAO_WORKER_HYBRIDFLOW_RUNNER_BYPASS_ENABLED=true` | Make **Bypass permissions** available. |

## First start with external state on a VPS

Stop the worker currently using the store and back up its `.kiao-config` with the documents.
Use the same document bind and keep the existing development and PostgreSQL volumes.
Give this DCMS root a separate, initially empty worker state volume. The new image relocates
`/data/.kiao-config` before preparing the Claude home or reading its managed settings.

For an existing Docker deployment, stop and rename the previous container before running this
example. Use its published port, document path and existing volume names. Keep any other
deployment settings, including service connections and migration options.

```bash
docker stop kiao
docker rename kiao kiao-before-state-move
docker volume create kiao-worker-state

store=/absolute/path/to/dcms-files
docker run -d --name kiao \
  -p 127.0.0.1:48302:80 \
  --mount "type=bind,source=$store,target=/data" \
  --mount type=volume,source=kiao-worker-state,target=/var/lib/kiao-state \
  --mount type=volume,source=kiao-dev,target=/opt/kiao/dev \
  --mount type=volume,source=kiao-postgres,target=/var/lib/postgresql/data \
  --env KIAO_WORKER_STATE_PATH=/var/lib/kiao-state \
  kiao:latest

docker logs kiao
```

Mount the state directory itself or a parent on the persistent volume. The state path must be
absolute and disjoint from the document tree, including on the Docker host when using binds.
Use a separate state volume or directory for each DCMS root. With the settings above, profiles,
logs and the file migration ledger are in `/var/lib/kiao-state`. The default Claude home is
`/var/lib/kiao-state/claude`. Keep separate Claude home or credential mounts if your deployment uses
them. When PostgreSQL is remote, keep its existing connection settings and backup procedure.

Check for `worker state relocated` followed by service readiness in the first startup log.
Check that the old `.kiao-config` is gone, then verify the profiles and conversation history in
Dashboard. Use the same mounts and state environment variable when replacing the container again.
For profiles that use Docker, include the private control bind and host path mappings in the
same launch command. [Connect the worker to Docker Engine](#connect-the-worker-to-docker-engine-on-linux)

### Recover an interrupted state move

1. Read the startup diagnostic and stop any other worker using the source or destination.
   Keep both volumes and any `.kiao-config.relocating/`, `.kiao-state-move-*` or
   `.kiao-state-moved-*` directories intact while a move is pending.
2. Correct the reported mount, permissions or disk-space problem. The destination needs space
   for a complete copy. Restart with the **same DCMS root and state directory**. The worker
   begins a fresh copy if the source is still under `.kiao-config`. If the source has been retired,
   it finishes the publication or cleanup step.
3. If the destination already contains independent state, keep both copies. Choose an empty
   persistent destination to adopt the legacy state. If keeping the existing destination,
   archive the legacy directory outside the document tree before starting.

For an unfinished move, use the new version to finish it. To return to a version configured for
the legacy layout after a successful move, stop the worker and restore the state from the
external directory or backup to `<dcms-root>/.kiao-config`, including its permissions.

## Connect the worker to Docker Engine on Linux

Use the following launch settings to let the worker run profiles on a **local Linux engine**.
The example uses the image's root account, a system daemon and the same named volumes as the
standard launch. If KIAO already runs, follow the [replacement steps](#update-an-existing-container)
and use your existing volume names, ports and other settings. For a locally built or loaded
image, substitute `kiao:latest` for the published image reference.

Docker resolves a profile's bind mounts **on the daemon host**. The example obtains the host
path of the local DCMS volume and mounts a **private control directory** from outside the
DCMS tree. Give each installation its own control directory, owned by the worker UID with
mode `0700`.

```bash
kiao_documents=kiao-documents
docker volume create "$kiao_documents"
kiao_store=$(docker volume inspect --format '{{.Mountpoint}}' "$kiao_documents")
kiao_controls=/var/lib/kiao-execution
sudo install -d -o root -g root -m 0700 "$kiao_controls"

docker run -d --platform linux/amd64 --name kiao \
  -p 127.0.0.1:48302:80 \
  -v kiao-dev:/opt/kiao/dev \
  -v kiao-postgres:/var/lib/postgresql/data \
  --mount "type=volume,source=$kiao_documents,target=/data" \
  --mount "type=bind,source=$kiao_controls,target=/run/kiao-execution" \
  --mount "type=bind,source=/var/run/docker.sock,target=/run/host-docker.sock" \
  --env DOCKER_HOST=unix:///run/host-docker.sock \
  --env "KIAO_WORKER_DOCKER_HOST_ROOT=$kiao_store" \
  --env KIAO_WORKER_EXECUTION_CONTROL_PATH=/run/kiao-execution \
  --env "KIAO_WORKER_DOCKER_HOST_CONTROL_PATH=$kiao_controls" \
  ghcr.io/kiao-lp/kiao:latest
```

For a **DCMS bind mount**, set `kiao_store` to the absolute host path of your existing document
directory. Use `--mount "type=bind,source=$kiao_store,target=/data"` for the `/data` mount.
If you use a custom target for DCMS, map its host source in `KIAO_WORKER_DOCKER_HOST_ROOT`.
`KIAO_WORKER_DOCKER_HOST_CONTROL_PATH` names the host source of the worker's
`KIAO_WORKER_EXECUTION_CONTROL_PATH`. [Docker volume inspection](https://docs.docker.com/reference/cli/docker/volume/inspect/) · [Docker bind mounts](https://docs.docker.com/engine/storage/bind-mounts/)

Keep any **existing external worker state mount** and its `KIAO_WORKER_STATE_PATH` setting.
With the default state under `/data/.kiao-config`, grant profiles access to individual DCMS
directories. To give a profile the whole DCMS root, first move the worker state to a separate
volume. [Move worker state](#first-start-with-external-state-on-a-vps) · [Configure profile mounts](container-profiles.md#mount-a-checkout-and-choose-where-the-task-starts)

### Docker socket access

Mount the socket only for a **trusted installation**. Access to a system daemon gives the worker
and scripts running directly as the worker account **root-equivalent control of the host**.
The containers launched under a profile receive their declared mounts and the individual
control resources for that execution. The Docker socket stays with the worker.
[Docker daemon security](https://docs.docker.com/engine/security/#docker-daemon-attack-surface)

If **Access denied** appears, check the socket owner and group, the worker's effective IDs and
the daemon's authorization rules. Recreate the worker with the required group if you change the
container's group settings. For a rootless engine, use its actual host socket and give the
worker's mapped identity access to the socket and control directory. Clear any `DOCKER_CONTEXT`
that selects another engine, since it takes precedence over `DOCKER_HOST`.
[Rootless Docker](kiao-executable.md#rootless-docker) · [Docker CLI settings](https://docs.docker.com/reference/cli/docker/)

### Check the connection

Open **Execution profiles** to see whether the worker can launch profiles. The check runs a
non-privileged test container on the selected engine and verifies the **DCMS and control
mounts**. Use **Check Docker again** or select **Re-read** in **Extensions and Components**
after making a change. You can prepare and save profiles while Docker is disconnected.

If the **probe image is missing**, run the `docker pull` command shown in Dashboard against
the same engine, then check again. For a **mount check failure**, verify the reported host path
and its worker mount. The check uses the engine's local image cache. Individual profiles still
need their own image and access to the directories they declare. [Execution profiles](container-profiles.md)

## Persistent data

The `kiao-documents` volume holds the DCMS root at `/data`, including Claude settings when
the worker uses its default state path.

On a new volume, Kiao initializes its **configuration, worker state and agentic resources**.
The E2E harness loads its test documents into a temporary store. Example documents copied by an
earlier image persist on existing volumes.

Dashboard starts with both side columns open and its default plugin selection on a new volume.
When upgrading a volume that still contains the exact test configuration shipped by an older
image, Dashboard initializes the default plugin selection on its next opening. Saved plugin
selections and panel layouts carry over when the container is replaced.

```
/data/
└── .kiao-config/claude/        KIAO_CLAUDE_HOME
    ├── managed-settings.json  policy → /etc/claude-code/managed-settings.json
    ├── .claude/settings.json  user settings
    └── .claude/CLAUDE.md      user memory, importing the container's instructions
```

The `kiao-dev` volume stores the Linux toolchain with its permissions and symlinks. [Development tools](#development-tools)

**Migrations.** The image bundles base source `kiao` and its helpers at `/opt/kiao/migrations`.
Use that bundled set for normal starts. Remove an old host bind over this directory when switching
to the 2026-10-20 baseline; it would hide the new source metadata and restore retired scripts.
A custom assembly must mount a complete current package, including `source.json`, `sources.json`
and helper dependencies, produced by the common staging script.

Migrations remain **off by default**. Opt in with
`KIAO_WORKER_MIGRATIONS_PATH=/opt/kiao/migrations`, or use
`KIAO_WORKER_MIGRATIONS_SOURCES=/opt/kiao/migrations/sources.json` instead. Set only one.
The ledger stays at `<state>/files-migrations.json`. Keep its volume when recreating the container.
A supported version-18 ledger is compacted automatically on the
first enabled start, and later starts resume its independent source histories. No manual reset is
needed. This baseline ships no active scripts that change document formats; the retired V001–V018
must not be replayed.

Read the [migration contract](../../solution-design/partitions/dcms/migrations.md) before opting in. Older/incomplete
ledgers need the [documented upgrade route](../../../migrations/cutover-2026-10-20.md).

**Claude settings.** List allowed tool calls in `/data/.kiao-config/claude/.claude/settings.json`
inside the container.

```json
{
  "permissions": {
    "allow": ["Read", "Glob", "Grep", "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)"],
    "deny": ["Bash(rm:*)", "Bash(git push:*)"]
  },
  "includeCoAuthoredBy": false
}
```

Reading and searching are granted outright; `Edit` and `Write` are left to be asked, one card at a
time. Beside it, `managed-settings.json` is the same shape but outranks the user file and is not
something a turn can override:

```json
{
  "permissions": { "deny": ["Bash(curl:*)", "Bash(docker:*)", "WebFetch"] },
  "disableBypassPermissionsMode": "disable"
}
```

Settings take effect on the next turn; the policy is copied at startup, so it needs a restart.
`docker logs kiao` reports what took effect:

```
[kiao] Claude managed settings installed from /data/.kiao-config/claude/managed-settings.json
[kiao] Claude memory: kiao-container.md refreshed (imported by /data/.kiao-config/claude/.claude/CLAUDE.md)
[kiao] Claude Code 2.1.357 found (home=/data/.kiao-config/claude). Use Usage in Dashboard to sign in.
[kiao-dev] installing declared packages: openjdk17-jdk maven
[kiao-dev] packages ready
[kiao] starting worker on 0.0.0.0:18080 (root=/data, auth=debug, claude-bypass=true)
```

## Boards

The image can use its included PostgreSQL and hybridflow-store, or connect to a shared
hybridflow-store instance. Dashboard and the runner reach the same instance through worker.

For a shared service, set `KIAO_WORKER_HYBRIDFLOW_URL` and
`KIAO_WORKER_HYBRIDFLOW_TOKEN`. Give each instance its own runner ID and persistent
store and development volumes. A selected agent's Git/APM publication is restored locally;
its execution provenance is recorded by the online service.

The `kiao-postgres` named volume at `/var/lib/postgresql/data` keeps boards across container
replacements. The embedded services use debug authentication and a per-start service credential
between the worker and hybridflow-store.

`KIAO_HYBRIDFLOW_STORE_DATABASE_URL` selects another PostgreSQL for a local
hybridflow-store. Set either the remote service URL or the database URL.

## APM resources

`docker restart kiao` restarts the same container. To run a new image, recreate the container
with the same mounts. The launch examples already include both mounts used by APM resources.

| Mount | Data retained across container replacement |
|---|---|
| `-v kiao-dev:/opt/kiao/dev` | APM's download cache in `home/.cache/apm/` by default |
| document volume | Git repositories in `agentic-resource-management/` |
| worker state directory | worker deployments in `agentic-packages/` and conversation history in `conversations/` |

The image includes the published agents, skills and MCP packages at
`/opt/kiao/agentic-snapshot`. In Dashboard, open a resource to read its path,
publication and sources. Edit those sources in the application checkout and rebuild
the image to deliver a new commit. To use another complete delivery, mount its directory
read-only and set `KIAO_AGENTIC_SNAPSHOT` to that mount.

Use `/agentic-resource-management/` in the host's DCMS browser for separate editable
agents under `agents/` and skill and MCP sources under `dependencies/`.

Read [agentic resources](../../solution-design/agentic-resources.md) for repository delivery,
APM dependency locking and execution records.

## Claude Code

### The harness CLIs

**Neither is in the image.** A fresh container has no `claude` and no `codex` on it, and the harness
tab says so and points here. Open the **Extensions and Components** panel, find *Claude Code CLI* or *Codex CLI*
under **Runtimes**, and install the one you want; it lands in `/opt/kiao/dev`, which is the volume
that survives the container being replaced, and the Conversations tab offers it from the next page load —
no restart. The same row removes it again.

Three reasons it is not baked in. It is a hundred-odd megabytes per CLI on an archive that gets
carried to a Windows machine by hand. Whoever runs the image usually wants one harness and not both,
and had no way of saying so: a CLI in an image layer is not the panel's to delete, and a
`docker run` would put it back anyway. And a CLI in a layer is pinned to the day the image was
built, where one on the volume is a click away from the current release.

If you would rather have one in the image — an offline machine, an image somebody else has to
reproduce — build it with `./bin/build-kiao-image.sh --preinstall claude-cli`, or
`--preinstall claude-cli@2.1.259` to pin the version. Its row then reads *on this machine*: no
uninstall, because that binary is not the panel's to delete, but the **switch** on the row still
withdraws the harness from the tab. That switch is on every harness row, whoever installed the CLI, and
it is the answer to "offer Claude but not Codex" — or the reverse — without touching a file.

`KIAO_WORKER_HYBRIDFLOW_RUNNER_CLAUDE_ENABLED=false` and `KIAO_WORKER_HYBRIDFLOW_RUNNER_CODEX_ENABLED=false`
are the same decision taken by the deployment rather than by whoever is at the panel: a veto, and
nothing in the panel overrides it.

### Signing in

In Dashboard, open **Usage → Claude → Log in to Claude**. Open the authorization page, sign
in and paste the code into Dashboard. The worker saves the session in the **Credential Store**.
Dashboard refreshes usage. The startup log reports the installed CLI version and its persistent home.

For **Codex**, open **Usage → Codex → Login**. Open the sign-in page in your browser,
enter the displayed device code and approve the request. This also works when the container is
on a remote server. You can use an API key instead. A signed-out Codex conversation opens Usage
before it is created, so you can sign in before sending your first message.

**Bypass permissions** is off unless `KIAO_WORKER_HYBRIDFLOW_RUNNER_BYPASS_ENABLED=true` says
otherwise, leaving **Manual** and **Manual Live** — the latter allowing a card you leave alone past
its delay (`manualLiveCountdownSeconds` in the worker state's `conversations.json`, 10 seconds when missing).
That is the one behavioural difference from a worker started by
`bin/local-start-kiao.sh` or running on a server, where the machine, the store and the person
prompting are the same party. A container is that person's too, but its port is published: whoever
reaches it can prompt it, and this is the image that travels.

The sign-in endpoints are on by default here (`KIAO_WORKER_HYBRIDFLOW_RUNNER_CLAUDE_LOGIN_ENABLED=true`,
`KIAO_WORKER_HYBRIDFLOW_RUNNER_CODEX_LOGIN_ENABLED=true`,
`KIAO_WORKER_HYBRIDFLOW_RUNNER_MUSE_LOGIN_ENABLED=true` and
`KIAO_WORKER_HYBRIDFLOW_RUNNER_VIBE_LOGIN_ENABLED=true`), as in the executable and a standalone worker.
Anyone who reaches the published port can bind this container's CLIs to their own
accounts — unremarkable on `localhost`, worth thinking about otherwise. `false` withdraws them
entirely.

### What persists, and where

Open **Tools → Credential Store** to sign in, set Pi API keys, manage Git SSH keys or repair a
service connection. The account vault is `/opt/kiao/dev/credentials/account.json`. Mount the
dev volume or a dedicated volume at that directory to retain credentials across container
replacement. The worker imports the previous credential files on upgrade.
[Project credentials](kiao-executable.md)

The CLI keeps its settings and transcripts with the DCMS state.

```
<state>/claude/                        KIAO_CLAUDE_HOME
├── .claude/settings.json             user settings
├── .claude/CLAUDE.md                 user memory — yours, plus one import line
├── .claude/kiao-container.md         what this container tells the CLI about itself,
│                                     rewritten from the image at every start
├── .claude/projects/…                session transcripts
├── .claude.json                      the CLI's own per-directory state
└── managed-settings.json             policy → /etc/claude-code/managed-settings.json
```

These files survive container replacement on the volume holding the worker state. A deployment
using the legacy default keeps them on the document volume under `.kiao-config/claude/`.

A persisted token is not a live session: the access token lasts 8 hours and is renewed as a side
effect of the panel being used, but a container left untouched for long enough can find its refresh
token lapsed. When that happens, sign in again from **Usage**.

To share one sign-in across several stores, or to keep it off a Windows bind mount, point the home
at a named volume: `-v kiao-claude:/var/lib/kiao/claude -e KIAO_CLAUDE_HOME=/var/lib/kiao/claude`.

The service passes `--setting-sources user`, so `.claude/settings.json` in the Claude home is
loaded and one arriving in the store through a `git pull` is not. Adding `project` to
`KIAO_WORKER_HYBRIDFLOW_RUNNER_CLAUDE_SETTING_SOURCES` means pulled content can install hooks that run inside
the container. The model and effort come from the panel, not from settings.

**Skills.** Each turn uses the skills in its agent's published APM package.
[Agentic resource delivery](/docs/solution-design/agentic-resources.md)

## Development tools

The image includes Alpine 3.24's `jq` for reading JSON and `rg` (ripgrep) for searching
repositories. Both commands are on `PATH` in shells and agent turns.
Use `kiao-dev add` to install additional packages such as a JDK or Maven. It records them on
the development volume so the next container reinstalls them at startup.

```powershell
docker exec -it kiao kiao-dev add openjdk17-jdk maven
```

`javac` works from that moment on — in a `docker exec` shell, and in a turn run from the **Claude**
tab, which inherits the same environment. It also still works in the container that replaces this
one tomorrow: `openjdk17-jdk maven` is now written in `/opt/kiao/dev/packages`, and the startup
reinstalls it from the volume's own package cache in about fifteen seconds, with or without a
network.

Package names are Alpine's, not Debian's — `openjdk17-jdk`, not `openjdk-17-jdk`; `build-base`,
not `build-essential`. `kiao-dev search jdk` finds them, and `apt install …` answers with the
command that does the same job here rather than "not found".

### From Extensions and Components

**Extensions and Components** in the Tools menu offers JDK 21 and JDK 25 as independent installs.
**Update** applies the latest patch for that row. JDK 21 uses the existing
`openjdk21-jdk` package declared on the development volume. JDK 25 uses the
checksum-verified Alpine Linux build of Temurin, unpacked on the same volume.
Adding or updating Java 25 preserves the Java selected on the container’s `PATH`.
PlantUML runs on its own JVM at `/opt/java`.

For a project or an agent, select the JDK in its build command. **Extensions and Components** shows
the actual home if the toolbox prefix is customized or a JDK was supplied separately.

```sh
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk   # JDK 21
# export JAVA_HOME=/opt/kiao/dev/java-25        # JDK 25
export PATH="$JAVA_HOME/bin:$PATH"
java --version
javac --version
```

Use **Uninstall** on either managed row to remove that JDK. The same panel installs
Node.js LTS and MCP servers. Each agent turn receives the servers registered there.

For Python, run `python3.12` or `python3.14` explicitly in the project command.
**Extensions and Components** shows Alpine’s Python on the row matching its actual version.
**Install** adds a separate uv-managed copy on the development volume. **Update**
and **Uninstall** apply to that branch. Both managed commands are versioned, so
`python3` keeps the interpreter already selected in the container. The image also
provides `uv` and `uvx` on `PATH` for installing and running Python tools.

### Asking Claude to install it

Which is how most of it actually happens: "install a JDK and Maven" in the **Claude** tab, rather
than a `docker exec`. That turn runs inside this container, so it can install — but left to its own
devices it reaches for `apt` (which no Alpine box has) or for `apk add` (which works, and is undone
by the next container without saying so). Three things keep it on the durable path.

**It is told.** The entrypoint installs the container's own instructions as Claude's *user* memory,
copied from the image at every start:

```
<dcms-root>\.kiao-config\claude\.claude\
├── kiao-container.md     the instructions, refreshed from the image at every start
└── CLAUDE.md             yours — it gains one line, `@kiao-container.md`, and nothing else
```

They say what the box is (Alpine, root, no apt), that `kiao-dev add` is the form that lasts, that
`apk add` alone is not, where a non-package install goes, and to check `kiao-dev status` before
promising anything will persist. User memory is the scope the CLI is started with
(`--setting-sources user`), which is also why a `CLAUDE.md` arriving in the store through a `git
pull` is not read. Write your own guidance in `CLAUDE.md` beside the import — that file is never
rewritten; `kiao-container.md` is, so image upgrades update the instructions.

**It is corrected.** `apt`/`apt-get` are stubs that print the Alpine equivalent. `apk` is wrapped:
it runs normally, output and exit status untouched, and one note follows a successful `apk add`
saying the package was not declared and how to declare it. `kiao-dev` and `setup.sh` are exempt —
what they install *is* declared.

**It can check.** `kiao-dev status` and `kiao-dev list` report whether the volume is really mounted
and what is declared, so the answer "it will still be there tomorrow" is one a turn can verify
rather than assume.

`KIAO_CLAUDE_CONTAINER_MEMORY=false` stops installing the memory; `KIAO_DEV_INSTALL_HINTS=false`
removes the stubs. Both leave `kiao-dev` itself untouched.

### What the volume holds

| Path under `/opt/kiao/dev` | |
|---|---|
| `packages` | **the declaration.** Alpine package names, one per line, `#` comments. Hand-editable; `kiao-dev add`/`del` write here |
| `setup.sh` | **the rest of the declaration** — anything a package cannot express. Run at every start, so keep it idempotent |
| `env.sh` | variables for the worker and the turns it starts |
| `apk-cache/` | the downloaded packages and the repository index. What makes the replay a local unpack, and what makes it work offline |
| `bin/ lib/ opt/` | tools installed by hand. `bin/` is first on `PATH` |
| `npm/ go/ cargo/ cache/` | where the global installs of npm, Go, Cargo and pip go, and where npm, pip, Go, Gradle and Maven keep their caches |
| `credentials/` | Encrypted worker credentials managed from the Dashboard. |
| `ssh/ m2/settings.xml npmrc` | **the credentials** — SSH keys, and the private registries of Maven and npm. See [SSH keys and private registries](#ssh-keys-and-private-registries) |
| `home/` | `HOME` for a `docker exec` shell — `.gitconfig`, shell history, and `.ssh`, `.m2`, `.npmrc` as symlinks to the three above |

The split that matters is between the **declaration** (`packages`, `setup.sh`, `env.sh`) — small,
worth backing up, the thing to edit when the needs change — and the **bytes**, which only make
replaying it fast. An Alpine package installs into `/usr`, i.e. into the container's writable
layer, which is why it is reinstalled at every start rather than merely found. Everything else on
that list is used in place.

### Commands

`kiao-dev` runs from a `docker exec` shell or a harness's shell tool inside the container.

| | |
|---|---|
| `kiao-dev add <pkg>…` | install now, and at every future start. A name that does not exist is not recorded |
| `kiao-dev del <pkg>…` | stop declaring, and uninstall here |
| `kiao-dev list` | what is declared, and whether this container has it |
| `kiao-dev search <term>` | find the Alpine name of something |
| `kiao-dev sync` | replay the declaration — what the entrypoint runs at startup |
| `kiao-dev status` | where everything lives, its size, and whether it is actually persisted |

`kiao-dev status` is the one to run first when something is missing: it says in its first line
whether `/opt/kiao/dev` is a mount at all. Without the `-v`, everything below still works and
nothing of it survives `docker rm` — the startup log warns about exactly that.

### Anything that is not an Alpine package

`setup.sh` is run at every start, after the packages. It is a plain script, so it covers an SDK
tarball, a private CLI, a `pip install`, a language toolchain — and because what it installs is on
the volume, the idempotent version of it is also the fast one:

```bash
#!/bin/bash
set -e
npm ls -g --depth 0 typescript > /dev/null 2>&1 || npm i -g typescript
```

Next to it, `env.sh` is sourced before the packages are installed — it is where a proxy, a registry
token or a `JAVA_HOME` belongs. It is *sourced*, so it holds assignments and no `exit`:

```bash
JAVA_HOME=/usr/lib/jvm/java-21-openjdk
PATH="$JAVA_HOME/bin:$PATH"
SDKMAN_DIR=/opt/kiao/dev/opt/sdkman
```

Everything it exports reaches the worker and the turns it starts. A `docker exec`
shell gets `PATH` and `HOME` from the image but not `env.sh`; `docker exec -it kiao
bash -l` reads it.

### SSH keys and private registries

An SSH key and a registry password are per-user files, and this container has no single `HOME`: a
`docker exec` shell gets `HOME=/opt/kiao/dev/home`, a Claude turn gets the Claude home under the
store. A key written to `~/.ssh` from a shell is therefore not the key a turn pushes with, and one
written anywhere outside the two volumes is gone when the container is replaced. So each of them
has **one** copy, on the dev volume, and every process is pointed at it:

| | Where it goes | What reads it |
|---|---|---|
| SSH migration source, `known_hosts`, `Host` blocks | `/opt/kiao/dev/ssh/` | `/etc/ssh/ssh_config`, rewritten at every start — so `ssh`, and `git` through it, whatever `HOME` |
| Maven repositories and credentials | `/opt/kiao/dev/m2/settings.xml` | `MAVEN_ARGS`, which carries `-s` on that path |
| npm registry and token | `/opt/kiao/dev/npmrc` | `npm_config_userconfig` — so `npm config set …` writes here by itself |
| Gradle credentials | `/opt/kiao/dev/cache/gradle/gradle.properties` | `GRADLE_USER_HOME` |

Each file is created empty at the first start, with a commented example inside, and never rewritten
afterwards. In a `docker exec` shell the familiar paths work too: `~/.ssh`, `~/.m2` and `~/.npmrc`
are symlinks to them, so `ssh-keygen` and `npm login` with their default answers land in the shared
copy rather than beside it.

```powershell
docker exec -it kiao ssh-keygen -t ed25519 -f /opt/kiao/dev/ssh/id_ed25519
docker exec kiao sh -c "ssh-keyscan github.com >> /opt/kiao/dev/ssh/known_hosts"
docker exec kiao cat /opt/kiao/dev/ssh/id_ed25519.pub
```

Register that public key with the forge, and `git push` over an ssh remote works — from a shell,
from the version-control panel, and from a turn running in the container. The `ssh-keyscan` is not optional: without
a known host key, the first connection stops on a prompt that a turn and the panel have no way of
answering. `id_ed25519`, `id_ecdsa` and `id_rsa` are tried by name; a key called anything else
needs a `Host` block naming it in `/opt/kiao/dev/ssh/config`, which is included ahead of the rest.

Maven and npm are configured the way they are anywhere else, only in those files:

```powershell
docker exec kiao npm config set registry https://nexus.example.com/repository/npm-group/
docker exec kiao npm config set //nexus.example.com/repository/npm-group/:_authToken <token>
```

and `<servers>` / `<mirrors>` in `settings.xml`, which the commented header of the generated file
shows the shape of. All of it survives `docker rm` — it is on the `kiao-dev` volume, which is also
to say **it is only as durable as that volume**: without `-v kiao-dev:/opt/kiao/dev` these files
are in the container and die with it, and `docker volume rm kiao-dev` takes the keys with the rest.
Back up `ssh/`, `m2/settings.xml` and `npmrc` along with `packages`, `setup.sh` and `env.sh` — they
are the declaration, not the bytes.

The image ships `openssh-client` for this; nothing else about ssh has to be installed. Keys are
kept `0600` and the directory `0700` at every start, which is what stops ssh from refusing a key
copied in from the host — on a named volume, which is where this belongs. A Windows bind mount at
`/opt/kiao/dev` reports modes it does not keep, and ssh will reject the key.

### Worth knowing

- **`/opt/kiao/dev/bin` comes first on `PATH`**, so a tool on the volume shadows the image's own —
  including `claude`, which is how the CLI is moved to another version without rebuilding.
- **PlantUML keeps its own Java.** The renderer runs on the trimmed runtime at `/opt/java`, verified
  at build time, whatever JDK gets installed and whatever `JAVA_HOME` `env.sh` sets.
- **`HOME` differs by who is asking.** A `docker exec` shell gets `/opt/kiao/dev/home`, on the
  volume. A Claude turn gets the Claude home under the store — its git identity and its transcripts
  belong with the documents they describe, not with the toolchain.
- **`kiao-dev del` obeys.** Naming something the image itself installed (`git`, `bash`, `nginx`)
  uninstalls it and breaks this container until it is replaced.
- **The volume only grows.** A JDK, Maven and their caches are a few hundred megabytes.
  `docker volume rm kiao-dev` throws the lot away, declaration included, and the next start is a
  clean one.
- **Nothing here changes the delivered image.** `dist/kiao-image.tar.gz` is the same size
  whether the box it lands on installs a JDK or not.

## Configuration

Set these variables with `docker run -e`. A non-empty `KIAO_WORKER_DCMS_ROOT` takes precedence
over its compatibility alias `KIAO_WORKER_ROOT_PATH`.

| Variable | Default | Purpose |
|---|---|---|
| `KIAO_WORKER_DCMS_ROOT` | `/data` | DCMS root, created at startup. Mount the document volume at this path. |
| `KIAO_WORKER_STATE_PATH` | `<dcms-root>/.kiao-config` | Worker state. For an external location, supply an absolute path backed by a persistent mount. See [first start with external state](#first-start-with-external-state-on-a-vps). |
| `KIAO_WORKER_DOCKER_HOST_ROOT` | Worker DCMS path | Absolute host bind source for the DCMS root. |
| `KIAO_WORKER_EXECUTION_CONTROL_PATH` | Worker's OS temporary directory | Base for private per-execution directories. For a containerized worker, use a dedicated host bind mounted outside DCMS. |
| `KIAO_WORKER_DOCKER_HOST_CONTROL_PATH` | Worker's resolved control base | Absolute host bind source for the control directory. |
| `SERVER_PORT` | `18080` | worker internal port |
| `KIAO_WORKER_AUTH_MODE` | `debug` | no login, matching the SPA's `VITE_NO_SECURITY=true` |
| `PLANTUML_PORT` | `8080` | PlantUML renderer internal port |
| `HYBRIDFLOW_PORT` | `18081` | hybridflow-store internal port — the boards over HTTP, through nginx at `/api/hybridflow/` |
| `PGDATA` | `/var/lib/postgresql/data` | the embedded PostgreSQL's data. Put a named volume here to keep the boards across `docker rm`; untouched when `KIAO_HYBRIDFLOW_STORE_DATABASE_URL` names another database |
| `KIAO_HYBRIDFLOW_STORE_DATABASE_URL` | *(empty)* | another PostgreSQL for this container's own hybridflow-store to serve, instead of the embedded one. Empty serves the embedded one; the schema is created and migrated at startup either way |
| `KIAO_WORKER_MIGRATIONS_PATH` | *(empty)* | one named base source; `/opt/kiao/migrations` is the in-image one (node is bundled) |
| `KIAO_WORKER_MIGRATIONS_SOURCES` | *(empty)* | assembly manifest, e.g. `/opt/kiao/migrations/sources.json`; use instead of `MIGRATIONS_PATH` |
| `KIAO_WORKER_MIGRATIONS_ENABLED` | `true` | master switch for the migration runner |
| `KIAO_WORKER_LINK_FIX_WORKERS` | `16` | how many files the link fixer reads at once after a rename or a delete. `1` makes the pass serial |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_CLAUDE_LOGIN_ENABLED` | `true` | the sign-in endpoints the **Sign in** button uses. `false` withdraws them |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_MUSE_LOGIN_ENABLED` | `true` | the endpoints the Usage tab's **Login** button uses. `false` withdraws them |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_CODEX_LOGIN_ENABLED` | `true` | Codex device-code and API-key login from Usage. `false` withdraws the login endpoints |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_VIBE_LOGIN_ENABLED` | `true` | [Mistral Vibe browser sign-in](../quick-guide/vibe-harness.md) from Usage or Credential Store. `false` withdraws the login endpoints |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_CLAUDE_ENABLED` | `true` | whether this deployment offers Claude at all. `false` keeps it out of the Conversations tab whatever is installed and whatever the panel says |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_CODEX_ENABLED` | `true` | the same for Codex. Availability also requires its CLI on the machine and the panel's switch enabled |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_MUSE_ENABLED` | `true` | the same for Muse |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_BYPASS_ENABLED` | `false` | **off in this image only.** Allows **Bypass permissions**, which runs the CLI with `--dangerously-skip-permissions` and asks nothing. Off, the mode is not offered and is refused if asked for; the manual modes are unaffected |
| `KIAO_CLAUDE_HOME` | `<state>/claude` | the CLI's sign-in, settings and transcripts, saved with worker state by default |
| `KIAO_CLAUDE_POLICY_PATH` | `<claude home>/managed-settings.json` | policy installed to `/etc/claude-code/managed-settings.json` at every start. Absent installs none, and removes none |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_CLAUDE_SETTING_SOURCES` | `user` | which settings the CLI loads |
| `KIAO_WORKER_MCP_PATH` | `/opt/kiao/kiao-mcp` | the bundled [kiao-mcp](../../../agentic-resources/mcp-kiao/README.md) servers a turn is given — the files and the boards. They reach *this container's* worker on the loopback address, so they act on the mounted store and nothing else. Empty withdraws them, and the turn is spawned with no MCP servers at all |
| `KIAO_WORKER_MCP_SERVERS` | `files,hybridflow` | which of them. Naming a server the staged bundle does not carry fails the start |
| `KIAO_WORKER_TOOLBOX_PATH` | `/opt/kiao/dev` | where the **Extensions and Components** panel installs what a turn asks for — a JDK, npm, Python, an MCP server. The dev volume, so an install survives the container being replaced. Empty makes the panel read-only |
| `KIAO_DEV_ENABLED` | `true` | replay the declared [development tools](#development-tools) at startup. `false` starts the services and touches nothing under `/opt/kiao/dev` |
| `KIAO_DEV_PACKAGES` | *(empty)* | Alpine packages to install on top of `/opt/kiao/dev/packages`, for declaring a box from a compose file rather than from inside it |
| `KIAO_DEV_INSTALL_HINTS` | `true` | the `apt`/`apt-get` stubs that name the Alpine equivalent, and the `apk` wrapper that follows a bare `apk add` with a note saying the package was not declared. `false` removes all three, for a third-party installer that probes `command -v apt-get` to decide which distribution it is on |
| `KIAO_CLAUDE_CONTAINER_MEMORY` | `true` | install this container's instructions as Claude's user memory, so a turn asked to install something knows where it is and which command lasts. `false` installs nothing and removes nothing |

## Logs

Use `docker logs --tail 100 kiao` for **startup and shutdown messages**. The services started
by the image write their own logs under **`/var/log/` inside the container**.

| Service | File |
| --- | --- |
| worker | `/var/log/worker.log` |
| agentic-resource-manager | `/var/log/agentic-resource-manager.log` |
| hybridflow-store | `/var/log/hybridflow-store.log` |
| PostgreSQL | `/var/log/postgres.log` and `/var/log/postgres-init.log` on initialization |
| PlantUML | `/var/log/plantuml.log` |
| nginx errors | `/var/log/nginx/error.log` |

For example, `docker exec kiao tail -n 100 /var/log/worker.log` reads the latest worker entries.
Replace `kiao` with your container's name. The files are stored in the container's writable layer
by default, so removing the container removes them. Services hosted elsewhere keep their logs on
their own hosts.

## Troubleshooting

- **`ERR_CONNECTION_REFUSED`** — the container is not running, or the ports are mapped differently.
  Check `docker ps`.
- **`docker load` says "no space"** — Docker Desktop needs more disk.
- **`docker ps` says `unhealthy`** — nginx is not serving `/dashboard/`. Check the container output
  for startup errors, then open the affected service's log. [Logs](#logs)
- **The boards page is empty, or says the service is not answering** — an empty list on a first
  start is correct: this container's boards start with none, and creating one is the first thing
  to do. Anything else is the hybridflow-store or the database:
  `docker exec kiao curl -fsS http://127.0.0.1:18081/healthz` says whether the first is up,
  and `/var/log/hybridflow-store.log` and `/var/log/postgres.log` say why not.
- **The container reports a remote hybridflow-store configuration error**. To use a shared
  hybridflow-store instance, set `KIAO_WORKER_HYBRIDFLOW_URL` and `KIAO_WORKER_HYBRIDFLOW_TOKEN`
  and leave `KIAO_HYBRIDFLOW_STORE_DATABASE_URL` unset. For embedded hybridflow-store, leave
  the remote URL unset. See [Boards](#boards).
- **The container still runs an older image** — `docker restart` reuses the original image.
  Pull or load the new image, stop and remove the old container, then [run it again](#run-it)
  with the same mounts and options.

  To prove which code is running, ask the container — a `0` or no output means it predates the fix:

  ```shell
  docker exec kiao grep -c "proxy_read_timeout 660s" /etc/nginx/http.d/kiao.conf
  docker exec kiao grep -o "link_fix_workers=[0-9]*" /var/log/worker.log
  ```

  The entrypoint re-renders the nginx config at every start, so editing it in a running container
  does not survive a restart. The SPA is a separate question: a production build ships a service
  worker, so the browser can keep running the previous bundle — hard-reload (Ctrl+Shift+R) or clear
  site data.
- **Claude Code asks you to sign in again**. Open **Usage → Claude** to renew the session. If
  it keeps asking after you replace the container, verify that the volume for the Credential Store
  is still mounted. [Diagnose Claude Code in Docker](#diagnose-claude-code-in-docker)
- **The policy is not applied** — the entrypoint logs at every start whether it installed one and
  from where. It reads `KIAO_CLAUDE_POLICY_PATH` only, at startup:
  `docker exec kiao cat /etc/claude-code/managed-settings.json`.
- **A Claude turn reaches for `apt`, or installs with `apk add` and it does not last** — it was
  not told where it is. `docker logs` has one `Claude memory:` line per start; if it is missing,
  `KIAO_CLAUDE_CONTAINER_MEMORY` is `false` or the image predates the mechanism. If it is there,
  check that `$KIAO_CLAUDE_HOME/.claude/CLAUDE.md` still holds the `@kiao-container.md`
  line — the import is added once, and a file replaced wholesale afterwards loses it.
- **A tool installed yesterday is gone** — `docker exec kiao kiao-dev status`. Either
  `/opt/kiao/dev` is not a mount, and the install went into a container that has since been
  replaced (add `-v kiao-dev:/opt/kiao/dev`), or it was installed with `apk add` rather than
  `kiao-dev add` and was never declared. `kiao-dev add` on the same package fixes both, and
  `docker logs` shows the replay at every start.
- **`git push` over ssh fails** — `Host key verification failed` is the missing `ssh-keyscan`;
  `Permission denied (publickey)` is a key the forge does not know, or one whose name is not among
  the three tried by default. `docker exec kiao ssh -G github.com` prints the identities and
  the `known_hosts` actually in force, and `docker exec kiao ssh -T git@github.com` says who
  the forge thinks is calling. `Bad owner or permissions` means the modes were not kept — the
  volume is a Windows bind mount rather than a named one. See
  [SSH keys and private registries](#ssh-keys-and-private-registries).
- **`WARNING: updating https://dl-cdn.alpinelinux.org/… DNS: transient error`** — expected on a
  machine with no network. apk says it cannot refresh the index and then installs from the
  volume's cache; the line that matters is the `[kiao-dev] packages ready` after it. The one case
  it is fatal is a package that has never been installed here before, which is not in that cache.
- **`docker ps` says `unhealthy` on the first start after declaring a JDK** — the packages are
  installed before the services, and a few hundred megabytes over a slow link outrun the health
  check's grace period. The next probe after nginx starts flips it back to `healthy`;
  `docker logs` shows where it is.
- **A delete or a paste is slow rather than broken** — raise
  `KIAO_WORKER_LINK_FIX_WORKERS`; a bind mount from the host is where that pass costs the
  most. `/var/log/worker.log` times every request (`elapsed=`), which says whether the time
  goes there at all.

### Diagnose Claude Code in Docker

Refresh Claude’s usage and reproduce the failed turn in Dashboard. Then paste this block into
**Docker Desktop → Containers → kiao → Exec**. The output contains the CLI version, the
worker’s view of the sign-in, and identifiers or error categories from recent worker logs.

```sh
sh <<'KIAO_CLAUDE'
kiao_pid=$(pidof worker | awk '{print $1}')
if [ -z "$kiao_pid" ]; then
    printf '%s\n' 'The KIAO worker is not running.'
    exit 1
fi
kiao_worker_var() {
    tr '\000' '\n' < "/proc/$kiao_pid/environ" | sed -n "s/^$1=//p"
}
kiao_path=$(kiao_worker_var PATH)
PATH="${kiao_path:-$PATH}" timeout 10 claude --version 2>/dev/null ||
    printf '%s\n' 'Claude Code CLI could not run.'
kiao_port=$(kiao_worker_var SERVER_PORT)
kiao_reply=$(curl --noproxy '*' -sS --max-time 25 -w '\n%{http_code}' \
    "http://127.0.0.1:${kiao_port:-18080}/hybridflow-runner/auth/status?harness=claude")
printf 'Worker auth-status HTTP %s\n' "$(printf '%s\n' "$kiao_reply" | tail -n 1)"
printf '%s\n' "$kiao_reply" | sed '$d' | jq -c 'objects | {loggedIn, authMethod, loginEnabled}' 2>/dev/null
awk '
    /usage unavailable/ && /component=harness-usage/ && /harness=claude/ {
        problem = "other usage failure"
        request = ""
        line = tolower($0)
        if (match($0, /Anthropic API status [0-9][0-9][0-9]/)) problem = substr($0, RSTART, RLENGTH)
        else if (line ~ /missing or expired|logged out|not logged in|still expired|please run \/login/) problem = "sign-in missing or expired"
        else if (line ~ /no such file|permission denied|read claude credentials/) problem = "credential file unavailable"
        else if (line ~ /dial tcp|timeout|certificate|connection refused/) problem = "network or TLS failure"
        else if (line ~ /missing header|invalid header/) problem = "usage headers missing or invalid"
        if (match($0, /request_id=[a-z0-9-]+/)) request = " (" substr($0, RSTART, RLENGTH) ")"
        usage = problem request
    }
    /prompt received/ && /harness=claude/ && match($0, /turn=turn-[a-z0-9-]+/) {
        turn = substr($0, RSTART, RLENGTH)
    }
    /process finished/ && turn && index($0, turn) && match($0, /exit_code=-?[0-9]+/) {
        result = turn " " substr($0, RSTART, RLENGTH)
    }
    END {
        print "Latest usage error: " (usage ? usage : "none recorded")
        if (result) print "Latest Claude turn: " result
    }
' /var/log/worker.log
KIAO_CLAUDE
```

**HTTP 200** reports the sign-in on the worker. If `loggedIn` is `false`, sign in from
**Usage**. If it is `true` and the turn still fails, use the turn ID to find its trace under
**Conversation details → Turn traces**. **HTTP 401 or 403** on the auth-status request indicates
that the worker requires an authenticated Dashboard request. In that case, use the request ID
from Usage or the command output to find the cause in the worker logs. Share the diagnostic output and identifiers
when reporting the issue. Treat the raw turn trace as private conversation data.
