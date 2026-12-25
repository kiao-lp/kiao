---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# agentic-resource-manager

This Go service delivers **published agent packages** to workers. It combines a validated
repository commit with any separate editable projects on the host. Read the [solution design](../../../docs/solution-design/agentic-resources.md)
for lifecycle, storage paths, environment overrides and execution binding; the
[conceptual DFD](../../../docs/architecture/data/agentic-resources.md) describes the information flows.

```sh
KIAO_AGENTIC_RESOURCE_MANAGER_AUTH_MODE=debug \
KIAO_AGENTIC_RESOURCES_PATH=/tmp/my-agents go run .
```

The service uses Git, Python 3.11+ and the APM version pinned in the
[resource catalogue](../../../agentic-resources.json). The local and e2e launchers use a matching
`apm` from PATH or install the catalogue version in a cached Python virtual environment.
They also check an explicit `KIAO_APM_BINARY`. `build.sh` produces a static
linux/amd64 binary; `go test ./...` checks the service lifecycle and adapters.

## Configuration

**Storage configuration** is centralized in the [storage inventory](/docs/solution-design/agentic-resources.md#storage-inventory). It covers
`KIAO_AGENTIC_RESOURCES_PATH`, `KIAO_AGENTIC_DEPENDENCIES_PATH`,
`KIAO_AGENTIC_RESOURCE_MANAGER_CACHE` and APM's own cache settings.

| Variable | Purpose |
| --- | --- |
| `KIAO_AGENTIC_SNAPSHOT` | Directory prepared by [agentic-resources.py](../../../bin/agentic-resources.py). Optional for a manager hosting only editable projects. |
| `KIAO_AGENTIC_RESOURCES_ROOT` | Initialize the editable workspace's Git and DCMS exclusions. |
| `KIAO_AGENTIC_RESOURCE_MANAGER_PORT` | HTTP port; default `18082`. |
| `KIAO_AGENTIC_RESOURCE_MANAGER_BIND` | Listen address; empty binds all interfaces. |
| `KIAO_APM_BINARY` | APM executable. Defaults to `apm`. The kiao image selects `/opt/kiao/apm/bin/apm`. |
| `KIAO_AGENTIC_RESOURCE_MANAGER_AUTH_MODE` | `prod` by default; `debug` for local verification. |
| `KIAO_KEYCLOAK_ISSUER_URI`, `KIAO_KEYCLOAK_JWK_SET_URI` | Required in prod; human JWTs require `files_user`. |
| `KIAO_AGENTIC_RESOURCE_MANAGER_SERVICE_TOKEN` | Optional technical bearer for consumers and server proxies. |
| `KIAO_AGENTIC_RESOURCE_MANAGER_CORS_ORIGINS` | Comma-separated browser origins. |

**Service consumers** use `KIAO_AGENTIC_RESOURCE_MANAGER_URL` and the service token. Dashboard
defaults to same-origin `/api/agentic`; `VITE_AGENTIC_RESOURCE_MANAGER_BASE_URL` overrides its
browser endpoint. The installed `kiao` command uses the shared server for source management and
keeps prepared execution packages locally.

## HTTP contract

A delivered resource carries a repository-relative `path` and a `commit`. The agent and
its current version also expose `path`. The manager serves the prepared package by ID
and commit. Editing, installing drafts, publishing, deleting and Git operations apply
only to separate editable projects. A conflicting older checkout stays on disk and
cannot replace a delivered agent.

`GET /healthz` is public. Other routes require authentication in prod.

| Route | Operation |
| --- | --- |
| `GET /agents` | Discover agent working trees, including manual clones. When a publication lock is available, `published.hasBrokerManifest` indicates whether the lock mentions `kiao-broker.json`. The worker uses this hint to skip unrelated deployments during credential discovery. |
| `POST /agents` | Import or initialize an agent at `repository` (Git URL or server-local path), or create a local draft with `name` and optional `harnesses`. |
| `POST /agents/inspect-repository` | With `{"repository":"…"}`, check Git access and return `{"agent":…}` from an isolated shallow clone. `agent` is `null` for an uninitialized repository. |
| `GET,PATCH /agents/{id}` | Read and edit the draft, including its supported `harnesses`. PATCH supports `If-Match`. |
| `GET /agents/{id}/skills` | List skill repositories and draft links with `name`, `available`, `linked`, `hasRemote` and `local`. |
| `GET /agents/{id}/mcp` | List MCP repositories and draft links with the same fields as skills. |
| `GET /agents/{id}/agents` | List agent repositories and draft links with the same fields as skills. |
| `PUT,DELETE /agents/{id}/{agents,skills,mcp}/{name}` | Link or unlink the repository. PUT accepts `{"local":true}` to use its working tree for draft conversations. An empty PUT or `{"local":false}` selects the Git remote when configured. |
| `POST /agents/{id}/publish` | Bump the agent version, resolve and compile the package, commit and tag the release, and push if a remote exists. |
| `GET /agents/{id}/versions` | Publications, oldest first. `packageCached` indicates a deployment in the manager cache. `packageProblem.recorded` identifies a saved preparation failure. `packageProblem.needsNewPublication` indicates a problem that needs a new release. |
| `GET /agents/{id}/remote` | Check for incoming branch commits (`behind`) and release tags (`newReleaseTags`). Returns `hasRemote` and can report a Git `problem`. |
| `POST /agents/{id}/pull` | Fast-forward the working tree and import new release tags from the remote. |
| `GET /agents/{id}/packages/{commit}` | Prepared deployment of a published full Git commit. |
| `POST /agents/{id}/packages/{commit}/prepare` | Prepare the same locked deployment in the manager cache. Returns 204 when ready. |
| `DELETE /agents/{id}/packages/{commit}/problem` | Clear the saved preparation failure for this commit. Returns 204, including when the message is already cleared. |
| `POST /agents/{id}/packages/draft` | Snapshot the agent and prepare its working-tree deployment. Returns `agent` and `package` with the same `draftId`. |
| `GET /agents/{id}/deletion` | Deletion warnings and current-state confirmation fingerprint. |
| `DELETE /agents/{id}?confirmation=…` | Delete the clone after confirming its current state. |
| `GET /agentic-resources` | Editable APM projects, their versions and Git state. |
| `GET /agentic-resources/{name}` | The working tree's package details and source file paths. `instructionFiles` lists instructions owned by the package. |
| `GET /agentic-resources/{name}/dependencies` | List declared APM dependencies with managed checkouts. `editable` identifies links covered by the agent's Agents, Skills and MCP module controls. |
| `GET,PUT /agentic-resources/{name}/file?path=…` | Read/write sources. PUT: `{path, content, revision?}`. |
| `POST /agentic-resources/{name}/file` | Create a source file from `{path, content}`. |
| `PATCH /agentic-resources/{name}/file` | Move a source file with `{path, destination, revision}`. |
| `DELETE /agentic-resources/{name}/file?path=…&revision=…` | Delete a source file at its current revision. |
| `POST /agentic-resources/{name}/{operation}` | `install`, `publish`, `pull`, `push`; publish agents through their agent endpoint. |

### Browse package files

Use `/agentic-resources/{name}/files` as the file client's base URL to browse an editable
working tree. The manager resolves the package name on its own machine. Paths are relative to
that repository and the empty path selects its root. Dashboard reaches this API through
`/api/agentic`.

Catalogue and package-detail requests with `?view=editor` return the package's entry file,
manifest presence and authored instruction paths. They omit the recursive `files` inventory.
The tree requests each directory as the reader opens it.

Skill entries can also return `skillName` from `SKILL.md` and `displayName` from
`interface.display_name` in the companion `agents/openai.yaml`. Dependency lists use the same
fields. The checkout's `name` identifies the repository in resource and dependency routes.

| Operation under the package base | Contract |
| --- | --- |
| `GET /list?path=…` | Direct children as `FileDto[]`, including directories. A missing folder gives an empty list. |
| `GET /info?path=…` | File or folder metadata, or JSON `null` for a missing entry. |
| `GET /getFile?path=…` | Bytes of a regular file. Add `revision=1` for a strong `ETag`. `HEAD` can obtain the same revision. |
| `PUT /update?path=…` | Multipart field `file`, UTF-8 text up to 4 MiB. Send the read `ETag` as `If-Match` to replace that revision. Success returns 204 and the new `ETag`. A changed or missing target returns 412. |

The [worker file contract](/docs/solution-design/partitions/dcms/files.md)
defines the common operations. Package paths exclude Git metadata, dependency and build directories,
and symbolic links. Creating, moving and deleting sources use the package's existing `/file`
commands. Move and delete accept either the source revision or its quoted `ETag`.
Agent source changes advance the draft revision under the same lock as edits from Overview.

### Publication and delivery

Initializing a supplied repository commits and pushes an unpublished draft. The repository name
supplies `name` when omitted. An existing agent supplies its own identity and fields on import.
Send `importOnly: true` to require an existing agent.

If APM reports missing locked files during import, the manager checks the same commit in a
clean deployment directory. A successful check imports the Git checkout with its original
lock. The package editor's `install` operation can populate the editable checkout on demand.

`agent.json` records identity and a nonempty `harnesses` array of `claude`, `codex`, `muse`, `pi` or `vibe`.
A newly created agent supports all five when the request omits `harnesses`. When reading an older
repository with a single `harness` field, the manager treats that harness as its sole supported
choice. Model, reasoning effort and Pi profile belong to the task or conversation's execution settings.

Both publication endpoints accept `{"bump":"major"}`, `{"bump":"minor"}` or `{"bump":"patch"}`.
The default is patch. The API returns the version as a string such as `"1.2.3"` and the Git
release tag as `"v1.2.3"`. Catalogue entries include the version used as the base for the next bump.

Publication refuses active temporary local overrides. A push with local resource dependencies
returns `409` with `pushConfirmation.dependencies` and `pushConfirmation.token`. After confirmation,
repeat the operation with the same bump and include `"confirmation":"<token>"`. The resource's
**Git push** operation uses the same confirmation exchange.

For an agent release, the manager records `apm.lock.yaml` in a fresh deployment directory.
It then exports the candidate Git commit and verifies an `apm install --frozen` in a second
deployment directory. The branch and tag advance only after this check succeeds. A failed
check leaves the draft available for correction and retry.

**Package format**: `format: "apm-deployment-v1"`, `project: "deployment"`, published `commit`
and `files`, a base64 byte map rooted at `deployment/`. Files include the committed APM lock,
projected skills, MCP configuration and installed dependencies. The manager excludes Git
metadata and APM's installation-specific `.apm-local/` directory when preparing a package.
For editable projects, preparation is lazy and cached by agent and commit. APM 0.39.1 can replay version 1
lockfiles published with 0.35.1 using `install --frozen`.
The package carries the original lock bytes from the tagged commit.
The manager can use a local dependency checkout when one of its branches or tags reaches
the locked commit. With no eligible checkout, APM fetches from the declared Git remote.
After a failed preparation, the manager keeps the diagnostic for that publication across restarts.
A successful preparation clears it. The repository's `install` operation resolves the editable
`apm.yml`. Changing a released dependency requires publishing a new version.

## Components

| Directory | Responsibility |
| --- | --- |
| `core/` | Agent/resource lifecycle and contracts. |
| `adapters/filesystem/` | Repository discovery, source editing, releases and package assembly. |
| `adapters/gitcli/`, `adapters/apm/` | Bounded Git and APM commands. |
| `adapters/cache/` | Persistent publication packages. |
| `adapters/httpapi/`, `adapters/auth/` | Resource API, JWT and technical bearer authentication. |
| `main.go` | Configuration, assembly and process lifecycle. |
