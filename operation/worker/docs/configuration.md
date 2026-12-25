---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Configuration

← [worker](/operation/worker/docs/README.md) · assumes the index.

The worker reads deployment settings at startup and resolves saved credentials for each service call.

In `prod`, every human JWT must carry `files_user`, granting the owner full API access from
every application. Keep issuer and JWKS validation enabled; assign the role explicitly to the
owner, never through default roles or public registration. There is no client-specific role
or root scope. Per-turn callback credentials and the hybridflow-store service bearer keep
their technical authentication. See the
[shared access contract](/docs/solution-design/protocol.md).

## Credential Store

Open **Tools → Credential Store** in Dashboard to configure connections even when hybridflow-store or the agentic resource manager is offline. Expand an entry to edit its fields and save them. Open the entry’s **More actions** menu and choose **Test connection** to check the saved account, repository or service. Leaving an existing secret blank preserves it. Editing or clearing an entry resets its test result. Supported harnesses also offer their native sign-in from this panel.

The worker declares each requirement by a stable ID. Built-in requirements supply a display name
and purpose. The project's `.kiao-credentials.json` can also describe its entries. Dashboard shows
the requesters and purpose in the expanded details. Fields carry labels and may
declare validation patterns and error messages. A requirement can reference a separately
registered acquisition or test procedure. Each catalogue read combines declarations with a vault snapshot.
The [runner inventory](../internal/hybridflow-runner/http/credential_inventory.go) checks these sources.

| Source | Declaration |
| --- | --- |
| Worker services and harnesses | The two service connections remain editable offline. Offered host harnesses declare sign-in independently of container channels. Launch-managed settings stay read-only. |
| Hybridflow cards | The worker checks for each Bitbucket status card type on active boards. The catalogue reports the matching types without card content or repository details. |
| Execution profiles | `bitbucket-status` and `codex-responses` request their fixed credentials. `git-ssh` and `ghcr-push` name individual keys. Discovery reads the declared bindings before any secret is supplied. Execution still checks every grant. |
| Host Git | For the DCMS repository's effective SSH remotes, the worker identifies the conventional keys its SSH hook would try. An SSH remote alone supplies no key name. |
| Pi profiles | When Pi is enabled, `private:` and `env:` references request keys. A profile with a model supplies the connection test. |
| Project | The current `.kiao-credentials.json` declares names and scopes. Validation and script access always use the current manifest. [Project manifest and script configuration](/docs/user-manual/deep-dive/kiao-executable.md) |
| Published agents | [Managed HTTP connections](http-broker.md) use their own IDs and storage. Native Atlassian values stay separate. Existing `ATLASSIAN_CONFLUENCE` values support maintenance and the connection test. |

The listing reports **demand** independently of `hasSecret` and `tested`. A live declaration
(`declared`) wins over an unavailable source. With no declaration (`none`), saved native
credentials stay editable. An incomplete check reports `unknown` for affected entries.
**`requesters`** lists current declarations by kind and display name. An optional ID
distinguishes namesakes. A requester can specify a purpose in addition to the shared
description. Agent declarations identify the integration. **`unavailableSources`**
lists checks that could not be completed, including on a partially verified entry.
During an outage, cached credential IDs and public broker descriptors can keep an entry
visible. Only live declarations supply requester names. A successful read replaces that
source's previous result.
Only current publications supply new connection templates. Reads leave values and grants untouched.

**Git configuration** sets the author name and email for commits. **Source Control** uses the repository's effective remote URL for authentication. Git SSH keys in Credential Store apply to SSH remotes. HTTPS remotes use Git's HTTP credential configuration on the worker host. The worker disables Git's terminal prompts and returns push and pull errors to Dashboard.

A conventional Git key can be scoped to a repository host with an `ssh://` URL. For delegated Git, the entry binds an exact repository to the server public key in `hostKey`. Pinning the server reserves this entry for explicit profile grants and its read test. A write grant also requires `allowGitPush`. **Test connection** reads the repository's HEAD with the saved identity and the applicable host check. [Container profile configuration](/docs/user-manual/deep-dive/container-profiles.md)

The authenticated worker API serves the following operations.

| Operation | Result |
| --- | --- |
| `GET /credentials` | `entries` lists declared and retained credentials. `available` contains fixed IDs for advance setup, and `templates` contains prefixes for named keys. Entries include field descriptions, procedure references, project scope, user, URL, secret presence and last test result. Eligible project entries include `allowSystemScripts`. Partial reads report `discoveryWarnings`, `manifestError` or `connectionError`. Use `?local=true` to skip board, Git remote and publication discovery. |
| `PUT /credentials/{id}` | Validates and saves the supplied fields. On a project entry, the owner can grant script access by sending `secret` and `allowSystemScripts: true` together, or revoke it with `allowSystemScripts: false`. Omitted fields retain their current values. |
| `POST /credentials/{id}/test` | Runs the declared check and records success or failure for the version tested. |
| `DELETE /credentials/{id}` | Revokes a named HTTP connection while retaining its binding. For ordinary entries, clears the values and prevents bootstrap inputs from recreating them. |

**Managed connections** use the same owner-only routes and named-key composer. A setup entry
has a `connection` object with `type`, `authScheme`, `mode` and an optional `tokenUrl`.
To create one, append the chosen `connectionName` to its template ID and PUT `url`, `secret`
and, when required, `user`. Send the displayed URL even when the field is read-only.
The worker resolves the template against the current publications. The response gives
the persistent ID `HTTP_BROKER.<name>` and `connection.name` for subsequent edits.
A saved connection remains available for rotation and revocation if its publication goes
offline. The response exposes secret presence only. Turn callback tokens cannot use these routes.

### Storage and upgrades

All workers under the account use `$XDG_CONFIG_HOME/kiao/credentials/account.json` by default
(usually under `~/.config`). Set `KIAO_CREDENTIALS_PATH` to choose an absolute, account-owned
directory outside the DCMS roots the account opens. Use the same location in every worker and
co-located service and include it in installation backups. The project manifest travels with
the documents and its values stay in the account vault.

The vault uses AES-256-GCM with a fresh random nonce on each atomic replacement. The envelope
identifies the format version and key. The key is shared with the previous format, so anyone
with the file and the software can decrypt it. The account directory uses mode `0700` and the
file uses `0600`. An exclusive file lock covers each read-modify-write transaction. Readers
open the latest complete snapshot.

The worker imports the previous root-hashed stores and the previous per-account fallback
directories under `/var/tmp` when using the default account location. It also imports the
current root's old vault, including an explicit `KIAO_WORKER_CREDENTIALS_PATH`. Imported entries
retain their original store and ID association. An import records the source fingerprint in
the same commit as the entries, then retires the old encrypted file. A retry can finish
cleanup without overwriting an edit in the account vault.

The worker also imports older credentials from `atlassian.json`, Pi keys and Git SSH identities.
It preserves the Atlassian workspace and repository and Pi profile references. It discovers
OpenSSH defaults, Git-named keys in `~/.ssh` and keys selected by the root's Git remotes, or reads
a dedicated `KIAO_WORKER_GIT_SSH_DIRECTORY`. Owner-managed inputs remain available to their
other users. Deployment-configured service credentials remain editable. A connection generated
when Kiao starts a service lives in that launch and appears read-only in the panel. An
explicitly saved connection for the instance takes precedence.

Claude Code, Codex, Muse and Mistral Vibe import an existing native file session when available. On Linux
each instance gives its CLIs private session directories on tmpfs. A worker projects edits
from the vault and checks the projected value before accepting a CLI token rotation. On
restart it can recover a rotation from its previous runtime. The instance's `native-runtime`
link is under `instances/<root-hash>/` inside the vault directory.

**Mistral Vibe** uses browser sign-in only. The `VIBE_TOKEN` entry holds the complete OIDC
session from `oidc_tokens.json`. The worker can import this file from `$VIBE_HOME` (default
`~/.vibe`) on startup. A saved session or an explicit clear takes precedence over the source file.
The entry exposes the browser procedure, the account check and the clear action. Its empty
`fields` array prevents manual secret entry. The [driver](conversations.md) runs the CLI
in a private home and captures refreshed tokens.
[Set up Mistral Vibe](/docs/user-manual/quick-guide/vibe-harness.md)

For new Codex sessions on the worker host, Codex reopens the native journal at the end of
the first turn and indexes its resolved path. This lets `codex exec resume` find the same
journal after the temporary credentials home is removed. If the first turn is interrupted
before indexing, the worker records the pending session in the conversation and retries
the operation at the next turn. Every resumed turn passes the resolved working directory to
Codex explicitly so the same thread can continue after the workspace moves.

For a systemd service, set `RuntimeDirectory=kiao-worker`, `RuntimeDirectoryMode=0700`, `RuntimeDirectoryPreserve=restart` and `Environment=KIAO_WORKER_CREDENTIALS_RUNTIME_PATH=%t/kiao-worker` in the service unit. Systemd creates a private directory whose lifetime follows the service across user logouts. Other installations use `/dev/shm` by default.

Git opens its private key through a memory file descriptor. Co-located hybridflow-store reads the same encrypted resource-manager connection. Standalone services continue to accept their deployment configuration.

## Deployment settings

Selected resolved settings are logged at startup without credentials, and a handful of
values are validated before the service binds its port — a bad value aborts start-up with an
ERROR line naming every problem rather than failing later at request time.

The worker uses the first non-empty value of `KIAO_WORKER_DCMS_ROOT` and its compatibility
alias `KIAO_WORKER_ROOT_PATH`. The table gives the standalone defaults.

**The harness settings are namespaced**, and the split is what a setting *is*:
`KIAO_WORKER_HYBRIDFLOW_RUNNER_<SETTING>` for what the deployment says about every harness — the bypass
gate, the turn cap, one policy and one turn registry whichever CLI runs — and
`KIAO_WORKER_HYBRIDFLOW_RUNNER_<NAME>_<SETTING>` for harness-specific settings: `CLAUDE`, `CODEX`,
`MUSE`, `PI` and `VIBE`. `internal/hybridflow-runner/config/config.go` defines the supported
compatibility aliases under `KIAO_WORKER_HARNESS_*`, `KIAO_WORKER_CLAUDE_*` and
`KIAO_WORKER_CODEX_*`. The namespaced name wins, then the `HARNESS_*` alias, then the flat alias
where defined. An explicitly empty namespaced value also wins; the setting's reader decides
whether that means a default, an omitted flag or a disabled feature.

| Env var | Default | Notes |
| --- | --- | --- |
| `SERVER_PORT` | `8080` | Listen port (prod: `18080`). |
| `KIAO_WORKER_DCMS_ROOT` | `/tmp` | [DCMS root](../../../docs/architecture/data/dcms-concept-catalog.md). Must be an existing directory. |
| `KIAO_WORKER_STATE_PATH` | `<dcms-root>/.kiao-config` for a direct worker | Absolute state directory. An external directory must be physically disjoint from the DCMS root. Installed kiao supplies an external default. See [Operational state](state.md). |
| `KIAO_KEYCLOAK_ISSUER_URI` | *(blank)* | JWT issuer validated on every request — the deployment's own Keycloak realm. **Validated:** required (non-empty) in `prod` auth mode. |
| `KIAO_KEYCLOAK_JWK_SET_URI` | *(blank)* | JWKS used to verify RS256 signatures. **Validated:** required (non-empty) in `prod` auth mode. |
| `KIAO_GIT_USER_NAME` / `KIAO_GIT_USER_EMAIL` | `Kiao Dashboard` / `dashboard@localhost` | Identity for Source-Control commits. |
| `KIAO_WORKER_MIGRATIONS_PATH` | *(blank)* | One named base source directory with `source.json`; alternative to `MIGRATIONS_SOURCES`. Empty path and manifest disable discovery. Scripts honour the store's `.kiao-files` declaration. |
| `KIAO_WORKER_MIGRATIONS_SOURCES` | *(blank)* | Assembly manifest with `base` and ordered `additional` directories. Paths are relative to the manifest; source IDs remain stable across installations. Configuring both settings is an error. |
| `KIAO_WORKER_MIGRATIONS_ENABLED` | `true` | Master switch. |
| `KIAO_WORKER_MIGRATIONS_FAIL_ON_ERROR` | `true` | Abort on script/runtime/checksum failure. False warns and stops all further migrations but permits serving. Configuration, ledger and persistence errors always abort. |
| `KIAO_WORKER_MIGRATIONS_TIMEOUT_SECONDS` | `600` | Positive per-script timeout, shared by every source. |
| `KIAO_WORKER_MIGRATIONS_NODE_BINARY` | `node` | `node` executable used to run migration scripts (resolved on PATH). |
| `KIAO_WORKER_LINK_FIX_EXTENSIONS` | `.md,.txt,.html,.htm,.csv,.json,.yaml,.yml,.adoc,.rst` | Comma-separated text extensions the link-fixer scans and rewrites after a rename/delete. |
| `KIAO_WORKER_LINK_FIX_WORKERS` | `16` | Concurrent link-fix workers; values below 1 use one worker. |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_CLAUDE_CREDENTIALS_PATH` | `~/.claude/.credentials.json` | Source of the existing Claude OAuth session on upgrade. |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_CLAUDE_LOGIN_ENABLED` | `true` | Exposes `/hybridflow-runner/auth/login/*`, which signs this host's `claude` CLI in from a browser. `false` removes the login endpoints; authentication status remains readable. |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_MUSE_LOGIN_ENABLED` | `true` | Exposes the Muse sign-in — the device flow and the API key — from the usage panel. `false` removes the login endpoints. |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_CODEX_LOGIN_ENABLED` | `true` | Exposes Codex device-code and API-key login in Usage. `false` removes the login endpoints; authentication status remains readable. |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_VIBE_LOGIN_ENABLED` | `true` | Enables Mistral Vibe browser sign-in from Usage and Credential Store. Authentication status remains readable when sign-in is disabled. |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_BYPASS_ENABLED` | `true` | Whether a turn may run in `bypassPermissions`, the mode that spawns the CLI with `--dangerously-skip-permissions` and asks nothing. On by default, which is what a machine whose owner is its only user wants. `false` withdraws the mode everywhere it can be chosen and makes `manual` the default for a request that names none; the two manual modes are untouched. The kiao image ships with it off — see `docs/user-manual/deep-dive/kiao-docker.md`. |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_MAX_TURNS` | `4` | Concurrent harness turns across every conversation. **Validated:** at least 1. |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_CLAUDE_SETTING_SOURCES` | `user` | Passed as `--setting-sources`; an explicit empty value omits the flag. The default keeps a `.claude/settings.json` arriving in the store through `git pull` from installing hooks that run as the service user — `--print` loads project settings with no prompt of any kind. **Validated:** every element is `user`, `project` or `local`. |
| `KIAO_WORKER_ACTIONS_PATH` | *(blank)* | The file-action manifest; blank disables the feature. **Validated:** must parse and declare well-formed actions. |
| `KIAO_WORKER_SHUTDOWN_COMMAND` | *(blank)* | What turns the machine off when a board's **Shutdown flow node** is played. Split on spaces and run without a shell. Blank — every deployment but `kiao`, which sets `systemctl poweroff` — is a service that cannot, and the flow node is then played and marked `error`. |
| `KIAO_WORKER_DASHBOARD_MCP_PATH` | `KIAO_WORKER_MCP_PATH` | Optional absolute bundle directory for **Share browser**. Development and test launchers point at the built reference package. The worker checks for `dist/dashboard-entry.js` and Node before advertising availability. Only an explicitly shared host prompt receives this tool. |
| `KIAO_WORKER_MCP_PATH` | *(blank)* | The staged `kiao-mcp` bundle whose servers a turn may be handed. Blank means those rows of **Extensions and Components** read *unavailable*. **Validated:** must be absolute, and every entrypoint it names must be readable. |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_CLAUDE_ENABLED` | `true` | The deployment's veto on Claude. It is a veto and not an offer: a harness is in the tab when this is on, its CLI is on the `PATH`, and **Extensions and Components** has not switched its row off — all three asked per request, which is what makes installing a CLI take effect on the next page rather than at the next restart. |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_CODEX_ENABLED` | `true` | Enable Codex when its CLI is installed. A CLI with automatic review can offer `auto` even when Bypass is disabled. |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_MUSE_ENABLED` | `true` | The same for Muse. Also accepts `KIAO_WORKER_HARNESS_MUSE_ENABLED`. |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_PI_ENABLED` | `true` | Deployment gate for Pi; no aliases. Installations, profiles and secrets are described in [Pi](/docs/solution-design/partitions/conversations/pi.md). |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_VIBE_ENABLED` | `true` | Enable Mistral Vibe when its switch is on in **Extensions and Components** and `vibe-acp` is on the worker PATH. |
| `KIAO_WORKER_HYBRIDFLOW_RUNNER_CODEX_IGNORE_USER_CONFIG` | `false` | Passes `--ignore-user-config` to a Codex turn this service hands MCP servers to — the counterpart of the Claude driver's `--strict-mcp-config`, and a far blunter instrument: it withdraws not the user's MCP servers but the user's configuration entire, model provider and catalogue included. A host whose `codex` is configured by hand stops working the moment it is on, which is why it is off by default and a deployment that owns its `CODEX_HOME` turns it on deliberately. |
| `KIAO_WORKER_MCP_SERVERS` | `files,hybridflow` | Seeds the toolbox ledger; the panel controls turn equipment once that ledger exists. Supported names are `files`, `hybridflow`, `units` and `cv`. The latter two require assembly-provided bundle overlays; naming one without its script fails startup. **Validated:** each name must be known and its bundle script readable when `MCP_PATH` is set. |
| `KIAO_WORKER_TOOLBOX_PATH` | *(blank)* | The one directory **Extensions and Components** may install into, and the whole of what it may write outside the state directory. Blank — the default — makes the panel read-only: a deployment that has not said where software may be installed has not agreed to software being installed. Deliberately not defaulted to a path under `$HOME`. **Validated:** must be absolute, and must not overlap the state directory, which is swept at startup. |
| `KIAO_WORKER_DOCKER_HOST_ROOT` | *(blank)* | Path to the DCMS root on the Docker daemon host when it differs from the worker's path. Required for a kiao container whose `/data` bind source has a different path on the host. **Validated:** must be absolute when set. [Docker Engine probe](toolbox.md). |
| `KIAO_WORKER_EXECUTION_CONTROL_PATH` | Worker's OS temporary directory | Optional absolute path to a dedicated directory outside DCMS, owned by the worker with mode `0700`. Each execution creates a private child here. |
| `KIAO_WORKER_DOCKER_HOST_CONTROL_PATH` | Worker's resolved control base | Absolute path to the same control directory on the Docker daemon host. Set when the worker's bind target differs from its host source. |
| `KIAO_WORKER_TOOLBOX_CATALOG_PATH` | *(blank)* | Absolute directory of `*.json` catalogue additions, merged in filename order after the embedded catalogue. Empty uses only the embedded catalogue. Invalid catalogues fail startup. |
| `KIAO_WORKER_TOOLBOX_BUNDLED_PATH` | *(blank)* | Absolute read-only runtime tree shipped with kiao; Pi profile resolution checks it after the writable toolbox prefix. |
| `KIAO_WORKER_TOOLBOX_IMAGE_INVENTORY` | *(blank)* | Absolute path to the image build's inventory of bundled runtime directories and Alpine package revisions. |
| `KIAO_WORKER_PLANTUML_REMOTE` | `false` | Show Graphviz updates as the responsibility of a separately deployed PlantUML service. The executable sets it when proxying to a PlantUML server. |
| `KIAO_WORKER_HYBRIDFLOW_URL` / `KIAO_WORKER_HYBRIDFLOW_TOKEN` | *(blank)* | Initial URL and bearer for **Hybridflow Credentials**. |
| `KIAO_AGENTIC_RESOURCE_MANAGER_URL` / `KIAO_AGENTIC_RESOURCE_MANAGER_SERVICE_TOKEN` | *(blank)* | Initial URL and bearer for **Agentic resource manager**. |
| `KIAO_CREDENTIALS_PATH` | `$XDG_CONFIG_HOME/kiao/credentials` | External directory for the system account's encrypted vault. |
| `KIAO_WORKER_CREDENTIALS_PATH` | Previous location for the DCMS root | Directory of the legacy worker vault to import. |
| `KIAO_WORKER_HYBRIDFLOW_EPHEMERAL` / `KIAO_AGENTIC_RESOURCE_MANAGER_EPHEMERAL` | `false` | Use the service connection from this launch. Launchers set these when they start the corresponding local service. |
| `KIAO_WORKER_CREDENTIALS_RUNTIME_PATH` | `/dev/shm` | Optional absolute path to an existing, worker-owned private directory on tmpfs outside DCMS for native CLI sessions. |
| `KIAO_WORKER_RUNNER_ID` | *(blank)* | Runner identity. A non-empty value overrides `runner.json`; otherwise that state document is read and adopted on save. |
| `KIAO_WORKER_LOG_FILE` | *(blank)* | Additional log destination, initialized before configuration is loaded. |
| `KIAO_WORKER_AUTH_MODE` | `prod` | `debug` permits all and decodes tokens without validation, for local verification only. When unset or empty, `SPRING_PROFILES_ACTIVE` containing `debug` (case-insensitive) selects debug mode as a compatibility fallback. An explicit auth mode wins. **Validated:** must be `prod` or `debug`. |

The [file contract](../../../docs/solution-design/partitions/dcms/files.md) owns the compile-time multipart upload cap.
The [migration contract](/docs/solution-design/partitions/dcms/migrations.md) owns source identities, ledgers, execution order,
locking, the active baseline and next version, and `worker migrate-files`.
The [store scope](/docs/solution-design/partitions/dcms/document-store.md#kiao-files) defines `.kiao-files` exclusions.
The [cutover](/migrations/cutover-2026-10-20.md) specifies supported stores and older upgrades.
