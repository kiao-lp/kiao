---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# The toolbox

← [worker](README.md).

The [toolbox wire contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-environment-equipment-development/references/toolbox.md) owns inventory states, registration rules
and the asynchronous job lifecycle. Dashboard's
[Extensions and Components design](/exchange/dashboard/docs/core/toolbox/configuration-panel.md)
owns the UI. This page describes worker's catalogue, installation ownership and runtime equipment.

`internal/toolbox` manages machine equipment through **Extensions and Components**. Each row reports
whether a component is installed and, for harnesses and MCP servers, whether it is enabled for turns.

## Catalogue and installation prefix

**What it may install is a shipped catalogue** (`internal/toolbox/catalog/pub.json`, embedded, and every
`*.json` the deployment staged beside it in `KIAO_WORKER_TOOLBOX_CATALOG_PATH` — a deployment
with components of its own drops them there under another name). A request names an id from it; there is no free-form command anywhere on the
wire, which is what makes an authenticated caller unable to ask for anything the deployment did not
ship. Each entry carries a recipe **per platform**, because the three places kiao runs get the same
component by three different routes.

**Nothing asks for root.** On a machine somebody owns and on a server the service user is not root
and never will be, so a JDK is a checksum-verified Temurin tarball, Node is the official LTS
tarball, Python is `uv python install`, and everything lands under one prefix,
`KIAO_WORKER_TOOLBOX_PATH`. Empty — the default — makes the panel read-only: a deployment
that has not said where software may be installed has not agreed to software being installed. The
one exception is the `kiao` image, where the process already *is* root, there is no sudo to ask,
and an install that skips `kiao-dev` does not survive the container being replaced.

## Runtime resolution

**Runtimes serve both turns and worker operations.** The worker uses `ffmpeg` for
`POST /media/saveSegments`. Its catalogue kind is `runtime`, and its `role` explains that use.
The inventory reports the selected executable's path and source in `runtime`, plus its package
identity when the host package manager reports one. On Alpine, the image records its package
revisions and bundled runtime directories at build time. A package installed or upgraded later
matches the image inventory when its installed revision matches. Toolbox ownership governs
installation and removal.

**Graphviz** uses the path in `GRAPHVIZ_DOT` when specified. The KIAO image pins this path for
its PlantUML process. For a separately deployed renderer, `KIAO_WORKER_PLANTUML_REMOTE` directs
the panel to the renderer deployment for Graphviz updates.

The service finds it through `RuntimeBinary` — the toolbox's copy first, the machine's after. The
build is BtbN/FFmpeg-Builds', the static builds FFmpeg's own download page sends Linux to: pinned
to a release branch rather than a tag, because every build is of a branch's newest commit, and two
files taken out of a `.tar.xz` that the machine's `xz` opens — which is why a machine without one
reads *blocked*, with the command to run, rather than failing after a 150 MB download. Alpine
installs the image's own package.

### Docker Engine

The Docker row's version describes the daemon. Its runtime path, source and package describe
the worker's client. The KIAO image includes the Alpine `docker-cli` package. A legacy Toolbox
install record does not give Toolbox ownership of the image's package.

The Docker probe resolves the catalogue's `docker-engine` client through `RuntimeBinary` and
probes the selected local Unix endpoint as the worker. On success it returns the tested
daemon-side `WorkspaceSource` and a `Launcher` that pins the client and endpoint. Both panels
read `GET /toolbox` for the check of the DCMS root and a temporary private control directory.
The worker removes this directory after the check. For a profile, `ContainerWorkspace` checks
the actual working directory and the execution's empty control directory in the same probe.

`KIAO_WORKER_DOCKER_HOST_ROOT` maps the worker's DCMS root to the daemon's absolute bind source.
Without it the resolved worker path is used directly. The check launches a digest-pinned Alpine
image from the engine cache with a read-only bind at `/workspace`, no network, all capabilities
dropped, no new privileges and UID/GID `65534:65534`. It compares the device and inode of the
mounted directories with the worker's values. The daemon resolves controls through
`KIAO_WORKER_DOCKER_HOST_CONTROL_PATH` when configured. The inventory reports
`workspace-failed` for a DCMS mapping failure and `control-failed` for an unavailable, invalid
or incorrectly mapped control directory. Each check creates its own empty control directory
using the same permissions and host mapping as a launch.
The launcher owns the Docker options and keeps daemon access on the worker. The execution
bootstrap verifies the actual profile mounts and read-write grants.
[Set up a native worker](../../../docs/user-manual/deep-dive/kiao-executable.md#docker-engine-for-the-worker) · [Set up the KIAO image](../../../docs/user-manual/deep-dive/kiao-docker.md#connect-the-worker-to-docker-engine-on-linux)

## Inventory and turn equipment

`<state>/toolbox.json` records installations and turn equipment. Its MCP selection is seeded once
from `KIAO_WORKER_MCP_SERVERS`; the ledger is the authority from then on, so changing equipment
requires no environment edit or restart. The [wire contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-environment-equipment-development/references/toolbox.md) defines
ownership checks for uninstalling, inventory states and registration defaults.

Harness runtimes — `claude-cli`, `codex-cli`, `vibe-cli` and Pi installations —
declare `harness` in the catalogue. The runner reads `HarnessOffered` per request and `MCPServers`
per turn. Installing or disabling a CLI therefore changes the next page's harness list without
a restart. The availability switch also handles binaries the panel cannot uninstall, including
those baked into an image that the next `docker run` would restore.

## Harness installation

The `vibe-cli` recipe installs `mistral-vibe` with uv. For uv tools, `python` selects the
interpreter and `version` pins the initial package version. The catalogue selects `vibe-acp` from
the installed commands. Version lookup and removal use the package name without the pin.

Codex installs the latest stable official release at each install, resolving GitHub's `/latest`
redirect and verifying the package against its `codex-package_SHA256SUMS`. The whole package stays
together, including the app server and Code Mode helper needed by current models. Build-time pins
such as `codex-cli@0.162.1` are also accepted; the installer translates them to release tags.

## Component updates

| Method | Path | Response |
| --- | --- | --- |
| `GET` | `/toolbox/updates` | Map keyed by catalogue ID. An entry reports `version` for a newer release or `checkFailed: true` if the check failed. |
| `POST` | `/toolbox/update/{id}` | `202 ToolboxJob` with `op: "update"`. Poll the existing job endpoint. |

The worker checks each eligible installation independently of the inventory request. A missing
entry means the worker found no update or the row is ineligible. Checks require a writable
toolbox and an installed or detected runtime with a supported recipe. The worker compares
numeric versions, ignores prereleases and checks the installed runtime again when the job starts.

| Component | Release source | Selection |
| --- | --- | --- |
| Claude Code and Codex | Claude release service and Codex GitHub releases | Latest stable release in the installed major for recipes following `latest` |
| Pi and Mistral Vibe | npm and PyPI | Highest stable version in the installed major, excluding deprecated or withdrawn releases |
| Node.js | Node distribution index | Installed major for updates, latest LTS for new installations |
| Temurin JDK | Adoptium assets for the worker OS and CPU | Each feature release separately, including patch and build numbers |
| CPython | uv download index or `UV_PYTHON_DOWNLOADS_JSON_URL` | Latest compatible patch per catalogue series, CPU and libc |
| Alpine Node.js and OpenJDK packages | Configured apk repositories | Same major or feature release, excluding packaging-only revisions |

The job installs missing dependencies first, then installs the selected release using the
catalogue recipe. It preserves the harness switch. A host or image runtime can receive a separate
copy under the toolbox prefix. For Alpine system recipes the job upgrades only the named packages
and retains their ownership. A package supplied by the image remains ineligible for removal.

Pi and Vibe opt in with `minorUpdates`. A repair uses the recorded version after an update.
[Pi validation](pi-qualification.md) runs before the new installation becomes available.
Profiles keep their exact installation IDs. Removing the latest writable Pi restores the previous
entry and requires moving any profiles that use the installation being removed.

## MCP probes

The [stdio probe](../internal/core/mcp/probe.go) checks the process status when the
input pipe closes during `initialize` or the output ends before a reply arrives.
If the server **exited without answering**, the diagnostic includes its **exit code**
and the end of its stderr output. Even an exit code of zero leaves the server disabled
if it gave no reply. Cancellation and timeout take precedence over pipe errors.

The [HTTP probe](../internal/core/mcp/http.go) selects the JSON or event-stream
decoder from the **base media type**. It discards the parameters before parsing
and limits the type and subtype together, including the slash, to 255 bytes.

MCP handshake probes, tool costs and
Claude's strict server selection belong to the [toolbox contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-environment-equipment-development/references/toolbox.md).
