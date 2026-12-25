---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Run a Script or Codex agent with a container profile

**Execution profile** selects where a Script or Codex conversation runs. **Worker host** is the default. Selecting a profile runs the interpreter or agent, its native commands and its packaged tools in a Linux container.

For a [Script](../hybridflow/flow-node-types.md#script), choose an image that supplies the
interpreter selected in **Spec**. A Python profile defines the Python environment. Install
the packages the script imports in that environment. The profile looks for `python3` or
`node` on its execution `PATH`, which defaults to `/usr/local/bin:/usr/bin:/bin`.
**System** uses `/bin/sh`.

## Set up the worker

1. Open **Tools → Execution profiles**. The panel checks that the worker can launch a test
   container and verify its DCMS and control mounts. Follow the action shown for any problem and
   select **Check Docker again**. **Extensions and Components → Docker Engine** shows the client
   and engine status. [Native Linux setup](kiao-executable.md#docker-engine-for-the-worker) ·
   [KIAO image setup](kiao-docker.md#connect-the-worker-to-docker-engine-on-linux)
2. Choose a local image by repository digest or image ID. The image supplies the toolchain, including `/bin/sh`, `/usr/bin/env`, `/bin/cat`, `stat`, `mktemp` and `rm`. Use an image with no declared Docker volumes. Load it on the selected engine before playing the card.
3. Choose **Add execution profile**. Enter a profile ID and the pinned image, add the mounts,
   environment variable names and service channels the task needs, then choose **Create profile**.
   You can save the profile while Docker is disconnected. Expand an existing profile to inspect
   or edit its settings. Use **More actions → Delete profile** to remove it.

Dashboard reads and updates `container-profiles.json` in the worker state directory. Profile IDs stay fixed so tasks can keep their selection. Saving changes applies them to future runs. Deleting a profile leaves it unavailable to tasks that selected it, so choose an available profile before playing those tasks again. A Codex conversation or terminal continuation that depends on an earlier profile revision requires that revision to resume. [Worker state](../../../operation/worker/docs/state.md)

This profile uses the probe image’s BusyBox tools. Create the `reports` and `results` directories directly under the DCMS root. Give the container UID traversal and read access to both directories and write access to `results`. Use dedicated data directories whose contents can be shared with every run granted that mount.

```json
{
  "version": 1,
  "profiles": [{
    "id": "report",
    "image": "docker.io/library/alpine@sha256:fd791d74b68913cbb027c6546007b3f0d3bc45125f797758156952bc2d6daf40",
    "mounts": [
      { "folder": "reports", "access": "ro" },
      { "folder": "results", "access": "rw" }
    ],
    "inheritEnv": ["LANG"],
    "scriptEnv": ["REPORT_TITLE"],
    "channels": []
  }]
}
```

| Field | What the process receives |
| --- | --- |
| `image` | The tools and files baked into this trusted image. The worker uses a non-root UID and GID, a read-only container root, a private writable `/tmp`, no Linux capabilities and disabled privilege elevation. |
| `mounts` | Each grant names a source, a container target and `ro` or `rw` access. A read-write mount persists changes in the source directory. The worker checks the mounted directory’s identity and creates and removes a write witness for each `rw` grant before starting. |
| `inheritEnv` | Named public values from the worker environment. Declare only values intended for the process and its descendants. |
| `scriptEnv` | Names that the card may supply through **Environment variables**. Card values override inherited values of the same name. Explicit project script secrets still require the owner’s grant in **Tools → Credential Store**. Verbatim occurrences are masked in both the terminal and the run log. |
| `channels` | Exact operations available on an execution-specific Unix socket. The container’s IP network is limited to loopback. An empty array gives it no service channel. |

The default `PATH` is `/usr/local/bin:/usr/bin:/bin` and `HOME` is `/tmp`. The default execution identity is UID/GID `65534:65534`. The image and mounts determine which files commands can reach. Mount ordinary directories in DCMS and keep them free of host sockets and other special files throughout the run. The worker rejects symlinked mount sources, overlapping sources and access to private worker storage. Bind mounts grant the directory tree itself and exclude submounts. [Docker bind mounts](https://docs.docker.com/engine/storage/bind-mounts/)

### Mount a checkout and choose where the task starts

Put this mount in a profile's `mounts` array. `source` is a DCMS path, including its leading slash. Use `/workspace` as the `target` of a single mount, or give each mount its own directory directly under `/workspace`. Set `access` to `ro` for reads or `rw` to persist edits and build outputs.

```json
{ "source": "/checkouts/project", "target": "/workspace/project", "access": "rw" }
```

Select the profile and enter `/checkouts/project` in **Task folder** on a Script or Codex AI card. The worker starts it at `/workspace/project`, so `./bin/build.sh` resolves inside the checkout. A task folder of `/checkouts/project/docs` starts at `/workspace/project/docs`. A card can also use a context reference such as `{{input.folder}}`. The terminal's **Continue in shell** reopens the original working folder with the original profile revision.

An empty **Task folder** selects the DCMS root as the source context. A profile starts at the target of the mount that covers this folder, or in `/workspace` if no mount covers it. A mount written as `{"folder":"reports","access":"ro"}` takes `reports` relative to the task folder and exposes it at `/workspace/reports`. On a Script using **Worker host**, select an explicit task folder to start there.

### Mount the entire DCMS root

Set the **DCMS source path** to `/`, choose `/workspace` as the **Container target**, and select
**Read-only** or **Read-write**. The single mount covers the first-level files and every directory
in the tree. Leave **Task folder** empty to start at `/workspace` with this example.

```json
{ "source": "/", "target": "/workspace", "access": "ro" }
```

Move existing worker state to an external location before using this grant. The worker checks for
overlap with state, the vault, native credential paths and execution controls, including overlap
through bind mounts. It names private remnants such as a legacy `.kiao-config`, an interrupted
state move or a `.kiao-execution-*` entry. Review the reported path and move retained private
data outside the DCMS tree. [State migration and recovery](kiao-docker.md#first-start-with-external-state-on-a-vps)

An ordinary checkout exposes its `.git` directory, including its history, index and references.
**Read-only** allows `git --no-optional-locks status` and other reads. With **Read-write**, the
worker uses the DCMS root's owner UID and GID so the container can edit, build and update Git
metadata with the checkout's existing Unix permissions. For a root-owned directory, the worker
uses the default identity. A root group is replaced by GID `65534`. The Docker engine's UID
mapping and the permissions on individual files still apply.
If Git reports dubious ownership and you trust this checkout, register its specific **container
path** in the container's Git configuration. The default `HOME` is temporary, so repeat the setup
in each fresh container that needs it.

```bash
git config --global --add safe.directory /workspace
git --no-optional-locks status
```

A linked worktree, submodule or checkout with a separate Git directory can have a `.git` file
that names a `gitdir` elsewhere. Git can read the metadata and any shared `commondir` only when
the profile's mounts already make those paths accessible and the references resolve inside the
container. If the metadata lives outside DCMS, use a checkout with its own `.git` directory in DCMS
or place the metadata in a directory the profile can mount and configure its container path.
[Git repository layout](https://git-scm.com/docs/gitrepository-layout) · [Git configuration](https://git-scm.com/docs/git-config)

Remote Git operations use the profile's `git-ssh` grants. The worker holds the vault and its SSH
identities. [Delegate Git over SSH](#g1--clone-fetch-and-push-over-ssh)

### Test a profile in a terminal

Expand the profile in **Tools → Execution profiles**, save its settings and choose **Test in terminal**. **Open terminal** starts a shell in the profile’s container and shows it in the **Terminal** tab. An empty **Task folder** starts the shell at the target of the `/` mount when present, or in `/workspace` otherwise. Enter a DCMS folder covered by a mount to start at its container path.

## Play and continue

Open the Script card in Dashboard, select **report** under **Execution profile**, then select **Play**. For example, with `REPORT_TITLE` set on the card, the following script writes a file visible on the host.

```sh
test -d reports && printf '%s\n' "$REPORT_TITLE" > results/title.txt
```

Use **Stop script** to cancel an active attempt. The card’s timeout covers preparation and execution. A missing profile, image, mount, service connection or engine fails the attempt. Dashboard keeps the diagnostic and any captured output. **Continue in shell** opens a fresh container with the original profile, mount checks and network grants. The card’s environment overrides belong to its original attempt. A changed or unavailable profile leaves the terminal in **Log only** mode. A reconnected viewer can rejoin an open shell.

## G1 · Delegate a service status request

Add an entry to a profile’s `channels` array to allow one service call. The following grant permits a read of the board list through the worker’s configured hybridflow-store connection.

```json
{
  "transport": "http-status",
  "destination": "https://store.example.com",
  "resource": "/boards",
  "operation": "GET",
  "credential": "KIAO_WORKER_HYBRIDFLOW"
}
```

Set the destination to the base URL saved for that connection in **Credential Store**. The supported connections are hybridflow-store (`KIAO_WORKER_HYBRIDFLOW`) and agentic-resource-manager (`KIAO_AGENTIC_RESOURCE_MANAGER`). Both require a configured service bearer. Use HTTPS or an HTTP loopback IP for a co-located service. The public request contains the transport, destination, exact resource path and method. The allowed methods are `GET` and `HEAD`.

For an image that includes curl, this command returns a JSON object such as `{"status":200}`.

```sh
curl --unix-socket "$KIAO_CHANNEL_SOCKET" --fail-with-body \
  --json '{"transport":"http-status","destination":"https://store.example.com","resource":"/boards","operation":"GET"}' \
  http://localhost/delegate
```

The worker matches all four fields against this execution’s grants and rereads the connection before each request. It sends the bearer directly to the configured service, with redirects disabled. Only the numeric status crosses back into the container. An exit, stop, timeout or failed start closes the channel and cancels calls in flight. An interactive continuation obtains a new channel. [Runner integration](../../../operation/worker/docs/playing-board.md)

## Read a Bitbucket pull request or commit status

A **Script** can read the state of one pull request or the combined build status of one commit. For example, a release script can check whether pull request 42 in `team/project` has merged. The worker makes a `GET` to `https://api.bitbucket.org/2.0/repositories/team/project/pullrequests/42?fields=state`. To wait until a target state is reached, use the **Bitbucket PR Status** or **Bitbucket Commit Status** card. [Bitbucket events](../hybridflow/flow-node-types.md#bitbucket-pr-status)

1. On the worker that will run the card, open **Tools → Credential Store**. Select **Atlassian · Bitbucket** in the list or use **Add credential** to prepare it before saving the channel. Save a repository access token with **Pull requests → Read** for a PR or **Repositories → Read** for commit builds. With an Atlassian account API token, also enter the account email. The worker uses bearer authentication for a repository token and HTTP Basic for an account token. [Bitbucket credential setup](../hybridflow/flow-node-types.md#worker-credentials-for-bitbucket-events)
2. Add the grant below to the profile's `channels`. Replace the workspace, repository and PR number with the ones the script needs. In the card, select that **Execution profile** and remove the Bitbucket credential from **Environment variables**.

```json
{
  "transport": "bitbucket-status",
  "destination": "https://api.bitbucket.org",
  "resource": "/2.0/repositories/team/project/pullrequests/42",
  "operation": "GET",
  "credential": "ATLASSIAN_BITBUCKET"
}
```

3. In an image with curl, run the following script. A merged PR returns `{"state":"MERGED"}`. Changing the request to another PR number or to `POST` returns **403** when the profile grants only the operation above.

```sh
curl --unix-socket "$KIAO_CHANNEL_SOCKET" --fail-with-body \
  --json '{"transport":"bitbucket-status","destination":"https://api.bitbucket.org","resource":"/2.0/repositories/team/project/pullrequests/42","operation":"GET"}' \
  http://localhost/delegate
```

**Commit builds.** For a commit, set `resource` in both the grant and the request to `/2.0/repositories/team/project/commit/<hash>/statuses`, using 7 to 40 lowercase hex digits. The worker requests the build states and follows pages of that exact collection. It returns `FAILED`, `INPROGRESS`, `STOPPED` or `SUCCESSFUL` in the `state` field. An empty state means there is no aggregate status to act on. [Bitbucket commit statuses](https://developer.atlassian.com/cloud/bitbucket/rest/api-group-commit-statuses/)

**What reaches the script.** The worker reads the current token for each check. It returns only the state. A provider refusal, redirect, unrecognized PR state or out-of-scope page link gives the script **502** with an empty body. The provider's headers and diagnostics stay on the worker. Clearing the token prevents the next check. Ending the execution cancels a check in progress.

## G1 · Clone, fetch and push over SSH

1. On the Git server, grant a **read-only deploy key** access to the intended repository. For a publishing profile, register a **separate write key** on that repository. The server controls which refs and objects readers can fetch and which refs the write key can update.
2. On the worker that will run the card, open **Tools → Credential Store → Add credential**. Select **Git SSH key**, name it `project-read`, and enter the repository SSH URL and its private deploy key. In **SSH server public key**, paste the server's OpenSSH public key on one line. Verify its SHA-256 fingerprint with the server administrator or the forge's published host keys. The server key identifies the host. The deploy key identifies the client.
3. Save the entry and choose **More actions → Test connection** on its row. The worker reads the repository's HEAD using the saved identity and pinned server key. For writes, create `project-publish` with the write key for the same repository and enable **Allow delegated Git push with this key**. Leave that option clear on `project-read`. A delegated identity must be an unencrypted OpenSSH or PEM private key.
4. In **Tools → Execution profiles**, select a pinned Linux image with native Git and the worker's CPU architecture. Add the first grant below to the read-only profile. A profile that can also publish receives both grants. In the Script card, select that profile under **Execution profile**.

```json
[
  {
    "transport": "git-ssh",
    "destination": "ssh://git@git.example.com",
    "resource": "/team/project.git",
    "operation": "read",
    "credential": "GIT_SSH.project-read"
  },
  {
    "transport": "git-ssh",
    "destination": "ssh://git@git.example.com",
    "resource": "/team/project.git",
    "operation": "write",
    "credential": "GIT_SSH.project-publish"
  }
]
```

With the repository URL `ssh://git@git.example.com/team/project.git` and a writable `results` mount, an ordinary script can run these commands on its first checkout.

```sh
git clone ssh://git@git.example.com/team/project.git results/project
git -C results/project fetch origin
```

To publish that checkout to a new ref, use `git -C results/project push origin HEAD:refs/heads/review` with the write-enabled profile. A successful push updates the remote under its normal branch protections and hooks.

**Repository matching.** Use an explicit SSH user and the lower-case hostname in the grant. Include a non-default port in the destination. Match the repository path exactly, including case and the leading slash for an absolute path. Git's home-relative form `git@git.example.com:team/project.git` uses the same destination and the resource `team/project.git`. Use that same form in the Credential Store. Each additional repository, including a submodule, needs its own grant and server permission.

**Host Git consumers.** Pinning the host key reserves that entry for the Credential Store read test and explicit execution grants. Keep a separate conventional entry if host tools also use this identity. A worker configured with only delegated keys keeps using the owner's usual SSH setup for host Git.

**Lifetime.** The worker supplies Git's SSH helper and a fresh Unix socket for the selected execution. Native Git and its children receive Git protocol data. The private key stays in the worker. Each connection checks the current vault entry. Clearing the entry or its push permission takes effect on the next connection. Ending the execution also closes connections already in flight. A terminal continuation gets a new socket after the worker checks the saved profile revision. [Agent integration and admission criteria](../../../operation/worker/docs/playing-board.md)

## Publish a Docker image to GHCR

On the worker's Docker engine, tag the intended image with its full destination reference.
For example, run `docker image tag kiao:latest ghcr.io/owner/kiao:latest` on the host.

In **Tools → Credential Store → Add credential**, select **GHCR publishing credential**.
Name the entry `release` and save `https://ghcr.io/owner/kiao`, the GitHub login, and its
package write token. Use a profile image with Bash and curl. Give the profile read access
to the script and add the following **GHCR image push** channel.

```json
{
  "transport": "ghcr-push",
  "destination": "https://ghcr.io",
  "resource": "/owner/kiao:latest",
  "operation": "PUSH",
  "credential": "GHCR_PUBLISH.release"
}
```

Select the profile on the Script and run `./bin/push-kiao-image.sh --repository ghcr.io/owner/kiao`.
The profile defaults to **`latest` alone**. To publish a version first, tag the same image
on the host with that version, add a matching channel and pass `--tag v1.0.0 --tag latest`
using your version in place of `v1.0.0`. [Host publication defaults](../../../bin/README.md#tags-and-an-existing-build)

The worker pushes the exact local tag on the same
engine that runs the profile. It reads the saved credential for each push and keeps the token
and Docker socket on the worker. The script receives the result through the execution's Unix socket.

## Start and resume a Codex agent

1. Deploy hybridflow-store with schema V068, the worker with its Docker toolbox catalogue, kiao-worker and Dashboard together. The client and worker use socket protocol 28. Enable the Codex harness and its **Bypass permissions** mode on the worker. The profile supplies the outer filesystem and network boundary.
2. Load a digest-pinned Linux image containing Codex, native Git and the utilities listed under **Set up the worker**. Include Node.js for packaged KIAO MCP servers and any other interpreters your agent declares. Make Codex available as `codex` on the image PATH. The image needs a writable `/var/tmp` for the execution user, conventionally mode 1777. Qualification used Codex CLI **0.173.0** on Debian Linux/amd64. The image must run both its Codex binary and the worker’s staged helper.
3. In **Tools → Credential Store**, select **Container Codex · OpenAI project API key**. Use **Add credential** if the channel is still being set up. Save an API key for the OpenAI project that should pay for these turns. Give that identity access to the model selected in Dashboard. The worker sends that project's bearer to the Responses API. The worker's ordinary Codex login, its native session directory and its encrypted credential store stay on the worker.
4. Add the grant below to the profile's `channels`. Add the exact `git-ssh` read or write grant above for each repository this agent needs. Choose a task folder and its mount as described above. An optional positive `turnTimeoutSeconds` limits container preparation and execution together.
5. In **Conversations → New conversation**, select the profile under **Execution profile**, then select the Codex agent and model. For a board task, choose a Codex agent in the AI card's **Options**, select the execution profile and choose **Play**. A blank selection uses **Worker host**. Send the next message in the same conversation to resume.

```json
{
  "transport": "codex-responses",
  "destination": "https://api.openai.com",
  "resource": "/v1/responses",
  "operation": "POST",
  "credential": "CODEX_RESPONSES_KEY"
}
```

**What the turn receives.** Native commands and the files MCP use the mapped task folder. When the task starts inside a mount, MCP file paths are relative to that directory. Other mounts are available to native commands at their configured targets. Git uses the same short-lived SSH channel as a Script. The worker stages the selected agent publication read-only, including its skill catalogue and stdio MCP commands. Uploaded attachments are individual read-only files. A linked image must be in a granted mount. Each turn starts with a fresh `CODEX_HOME`. Codex links its native session history to a Docker volume specific to this conversation, installation and profile revision. The volume is mounted at `/var/tmp`. Files the agent writes there also survive between turns. To find the retained volume after deleting a conversation, run `docker volume ls --filter label=kiao.codex.conversation=<conversation-id>`. Removing that volume discards its native resume history.

**Which calls the profile permits.** The worker accepts streaming inference for the selected model and inline input, uses `store: false`, and reads the current project key for each request. The provider can ask the local harness to call its tools. Provider-hosted web search, remote MCP, stored provider resources and remote media are outside this grant. Packaged stdio MCP servers run inside the container. Their turn credential opens a local file API with listing, metadata and reads in granted mounts, and updates in writable mounts. The worker rejects that credential on its own API, including Play, terminals, installation and the vault. A published tool that needs one of those operations receives a refusal.

**Resume and stop.** Every turn rechecks the saved profile revision, physical working folder and current service grants. A changed or removed profile requires a new conversation with an explicit selection. A cleared credential can be restored for the same profile. A missing native session or volume fails the resume. **Stop**, timeout, startup failure and exit close the execution channel. The next accepted turn gets a new socket and local file credential.

**Qualification.** The integration test uses a real Codex CLI, Git over SSH and a packaged Node.js MCP server in Docker. A local fixture supplies the Responses stream. During installation acceptance, run a short turn and resume against the intended project and model, then exercise the target forge with its pinned host key. Qualify the Docker daemon separately when using rootless mode. [Runner integration and qualification](../../../operation/worker/docs/playing-board.md)
