---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Executable

[User manual](../README.md) · [Quick guide: components and installation](../quick-guide/components-and-installation.md) · [Docker image](kiao-docker.md)

- [Install](#install), [start an instance](#running-an-instance) and [save defaults](#configuring-it-once)
- [Connect Docker Engine](#docker-engine-for-the-worker) and [set project credentials](#project-credentials-for-hybridflow-scripts)
- [Configure boards](#boards) and [agents](#agents)
- [Find logs](#logs) and [locate worker state and configuration](#where-things-are)

The `kiao` executable runs Kiao on a Debian-based Linux machine without Docker. Point it
at a folder and it serves that folder through Dashboard, on free ports, in a browser tab
it opens for you. Each folder has its own instance. It runs as you, with your files and
your machine's harness CLIs and credentials.

The installation includes Dashboard, worker, hybridflow-store, the PlantUML renderer,
the `kiao-mcp` servers and the toolbox. To use [boards](#boards), connect to an existing
hybridflow-store instance or provide PostgreSQL for the bundled service. Agents come from
the shared agentic-resource-manager deployed beside hybridflow-store. This page details
installation, command options and configuration.

Run the build commands from the Kiao source checkout, in the directory containing `bin/`:

```bash
./bin/build-all.sh                   # the shared build stage — once, before any kiao end script
./bin/install-kiao-executable.sh     # build and install (a few minutes, mostly the SPA)

kiao ~/some/project             # serve it, open a browser
kiao -d ~/some/project          # …in the background
kiao --list                     # what is running
kiao --stop all                 # stop it
```

## Install

[`bin/install-kiao-executable.sh`](../../../bin/install-kiao-executable.sh) builds the Dashboard SPA,
worker, hybridflow-store and the launcher in [`bin/kiao-launcher/`](../../../bin/kiao-launcher/),
fetches the PlantUML jar and installs the staged `kiao-mcp` bundle. It places these parts
in one directory and links the command into `~/.local/bin` by default. Make sure that
directory is on your shell's `PATH`.
It takes the reference libraries and the Dashboard dependency tree from
[`bin/build-all.sh`](../../../bin/build-all.sh) — the stage the two kiao end scripts share — and stops
with a pointer to it if that has not been run (see [`bin/README.md`](../../../bin/README.md)):

```
~/.local/share/kiao/
├── bin/kiao               the launcher — the only thing that gets run
├── bin/worker             the Go service, built for this machine
├── bin/hybridflow-store   started when a database is configured
├── web/                   the built SPA (VITE_NO_SECURITY, no service worker, /plantuml)
├── lib/plantuml.jar       the diagram renderer, pinned and checksummed
├── kiao-mcp/              the bundled MCP servers and their dependencies
├── catalog/               the toolbox catalogue
├── migrations/            named sources, active scripts and their helpers
└── VERSION

~/.local/bin/kiao -> ~/.local/share/kiao/bin/kiao
```

| Flag | |
|---|---|
| `--skip-spa` | reuse whatever is in `exchange/dashboard/build` — the usual flag when only the Go or the launcher code changed |
| `--plantuml-jar PATH` | ship this jar instead of downloading the pinned one — an offline install, or a jar you keep yourself |
| `--skip-plantuml` | install without fetching it; whatever jar is already installed stays |
| `--system` | install into `/usr/local` for everyone on the machine (needs `sudo`) |
| `--prefix DIR` / `--bindir DIR` | install somewhere else entirely |
| `--uninstall` | stop the instances, remove the parts and the executable |

Reinstalling over a running instance is safe: the binaries are unlinked and replaced rather than
written over, so what is running keeps the files it opened and the next start gets the new ones.

**Upgrading from `kiao-dcms`** is a reinstall: the old executable is removed, the installed
tools move from `~/.local/share/kiao-dcms/toolbox` to `~/.local/share/kiao/toolbox`, and
`~/.config/kiao-dcms/config.env` moves to `~/.config/kiao/config.env`. Until that move, the
new executable reads the old config and the old instance registry, so `--list` and `--stop`
still see instances it did not start. `KIAO_HOME` replaces `KIAO_DCMS_HOME`; the old name
is still honoured.

Building requires Git, a run of `./bin/build-all.sh`, Go 1.27.5+ (`./bin/install-go-toolchain.sh`),
Node.js 24 LTS with npm, and access to github.com for the jar (cached in `dist/cache/plantuml`
after the first time). To run with: `git`, the `claude` CLI
if the Claude tab is wanted, and — for diagrams — a JRE and `graphviz`, the two parts of PlantUML
that come from the machine rather than from here: `sudo apt install default-jre-headless graphviz`.
The install names whichever of those is missing and installs anyway — none of them is needed to
edit markdown.

## Running an instance

`kiao [folder]` serves the given folder as the DCMS root. The folder must exist and defaults
to the current directory.

| Option | |
|---|---|
| `-d`, `--detach` | run in the background, in its own session; the URL and the log path are printed before it returns |
| `--port N` | serve Dashboard on this port instead of the next free one |
| `--no-browser` | do not open a browser |
| `--migrations` | run the file-store migrations on this folder at startup (see below) |
| `--plantuml PATH` | a `plantuml.jar`, or a command taking `-tsvg -pipe`, instead of the one that ships with the executable |
| `--plantuml-server URL` | send diagrams to a PlantUML server instead of rendering them here |
| `--list`, `--stop [folder\|all]` | the running instances; stopping one, or every one |

**Ports** are taken in order from 48400 upwards — Dashboard, then the worker, then the
hybridflow-store on an instance that has boards — skipping whatever is already listening. That keeps them below 49152, which on WSL2 is the difference between
a port you keep and one Windows takes back, and above the fixed `bin/local-start-*.sh` ports
(482xx–483xx), so an instance and a local-start never collide. Only Dashboard is meant to be
visited; it is bound to `127.0.0.1` and proxies the API to the worker beside it, the way
nginx does in the image.

**Starting a folder that already has an instance opens its browser tab**, rather than failing or
starting a second one. Two of them could not run anyway — the worker locks the store's state
directory — and what was wanted was the folder, open.

**Stopping** is Ctrl+C in the terminal that started it, or `kiao --stop <folder>` for a
detached one. This also stops the worker and operations it started, including turns,
`git push` operations and migrations.

## Configuring it once

```
~/.config/kiao/config.env    # $XDG_CONFIG_HOME/kiao/config.env, if that is set
```

Read at every start, so that starting an instance is `kiao .` and not four exports. The
install script writes a commented template the first time and never touches it again.

`KEY=value` a line, `#` comments, a leading `export` tolerated so the same file can be sourced by a
shell, quotes optional. **What is already exported wins**, so trying something out for one run is
still one export and the file stays put.

Every variable in it reaches the worker and the hybridflow-store too — they are children of
this command and inherit its environment — so it is the one place to answer for all three. That
includes `KIAO_WORKER_SHUTDOWN_COMMAND` and `KIAO_WORKER_TOOLBOX_PATH`, which the
template lists.

A file holding a credential — a key with `TOKEN`, `PASSWORD`, `SECRET` or `DATABASE_URL` in its
name — that anybody but its owner can read is **refused**, with the `chmod 600` to type. `ssh`
does the same for a private key, for the same reason. `bin/local-start-kiao.sh` reads the same file,
so a machine is configured once and both entry points agree.

The start says which file it read:

```
  config         /home/me/.config/kiao/config.env
```

## Docker Engine for the worker

Open **Execution profiles** to see whether the worker can run profiles. Select **Check Docker
again** after changing the setup. The same check is available under **Extensions and Components →
Docker Engine** with **Re-read**. It launches a temporary container as UID/GID `65534:65534`
on the engine selected by the worker. The container checks the DCMS and private control
directories with read-only mounts and no network.

| Docker Engine status | Action on the Linux host |
| --- | --- |
| **Client missing** | Install Docker Engine with its CLI for your distribution, or add the installed client to the worker's `PATH`. |
| **Daemon unavailable** | Start the engine already installed. For a system service on systemd, use `sudo systemctl start docker`. Check that the worker's context points to its Unix socket. |
| **Access denied** | Check the worker's access to the selected socket and the engine's authorization rules. After granting access via group membership, restart the worker under the account with its updated groups. The `docker` group on a system daemon grants root-equivalent access. |
| **Probe image missing** | Run the `docker pull` command shown in the row against the same engine. The check uses a pinned image from the local cache. |
| **Workspace check failed** | Check the DCMS path. For a containerized worker, map it to the directory seen by the daemon. |
| **Control directory check failed** | Check that the worker can create files in its private control directory and the daemon can mount them. |
| **Usable by the worker** | The test container verified the DCMS and control mounts on the selected engine. |

Each profile launch also verifies a private directory for its control files on this engine.
A native worker uses its system temporary directory by default. Set
`KIAO_WORKER_EXECUTION_CONTROL_PATH` to a worker-owned directory with mode `0700` outside
DCMS when the temporary directory is outside the daemon's view or inside DCMS.

Use the host package manager and service setup for a native worker. The KIAO image includes the
client. [Install Docker Engine](https://docs.docker.com/engine/install/) · [Linux post-installation](https://docs.docker.com/engine/install/linux-postinstall/) · [Connect the KIAO image to Docker Engine](kiao-docker.md#connect-the-worker-to-docker-engine-on-linux)

### Rootless Docker

Use the account running the worker. Install Docker's rootless components and the `newuidmap`
and `newgidmap` commands, provided by `uidmap` on Debian and Ubuntu. An administrator assigns
at least 65,536 subordinate UIDs and GIDs to that account in `/etc/subuid` and `/etc/subgid`.
Run `dockerd-rootless-setuptool.sh install` as the worker account and check the daemon with
`systemctl --user status docker`. For a service that must survive logout, enable lingering
for the account. [Docker rootless setup](https://docs.docker.com/engine/security/rootless/)

Start the worker with the rootless Docker context or set `DOCKER_HOST=unix:///run/user/<uid>/docker.sock`
in its launch environment, substituting the daemon's actual socket path. Clear `DOCKER_CONTEXT`
if it selects a different engine. Rootless Docker remaps container IDs. Grant the mapped user
access to the intended working directory when the directory has restrictive permissions.
[Rootless client and daemon settings](https://docs.docker.com/engine/security/rootless/tips/)

Use **Execution profile** on a Script card to run it with selected mounts and service channels. [Configure script profiles](container-profiles.md)

### Verify delegated authentication from Dashboard

Use a **test installation** with a fresh DCMS root, its own hybridflow-store database and
agentic-resource-manager. Build Dashboard with the matching kiao-worker library and run
the worker with the toolbox catalogue from that build. This procedure uses store schema
**V068** and socket protocol **28**.
Connect the test services in **Tools → Credential Store**. Confirm that Boards opens and
that the published test agent appears under **Conversations → New conversation**.
[Start a throwaway stack](../../../agentic-resources/agent-kiao-developer/.apm/skills/verify/SKILL.md)

**Test data.** Use a disposable SSH repository `team/project.git` with a commit on `main`
and a separate `updates` branch. Register two generated deploy keys, one read-only and one
with permission to create a branch. Record the server public key and verify its fingerprint
through the server administrator or the test forge. Use a test hybridflow-store connection
that requires its own service bearer, or put that check on a test HTTP service in front of
the store. The examples use `http://127.0.0.1:48312` for that connection and
`ssh://git@git.example.com/team/project.git` for the repository. Substitute your actual
test endpoints everywhere they appear. The Responses key must belong to a test OpenAI
project that can use the selected model. The automated check can use a local Responses
fixture instead. [Codex requirements](container-profiles.md#start-and-resume-a-codex-agent)

1. **Check Docker.** In **Tools → Extensions and Components**, choose **Re-read** and find **Docker Engine**.
   If the panel's close button covers **Re-read**, focus **Re-read** with **Tab** and press
   **Enter**.
   If the probe image is missing, run the pull command shown in the row on the worker's engine.
   Re-read until the row reports **Usable by the worker**. Load a pinned Linux image with Git,
   curl and Codex on that engine. Create a `results` directory at the test DCMS root and grant
   container UID/GID 65534:65534 write access there and traversal to the root. If Docker Engine
   is missing from **Extensions and Components**, verify that the worker loaded the toolbox catalogue from this
   build.
2. **Check the existing card.** Create a file named `owner-host-witness` in the test DCMS root.
   Open an existing Script card on the test board with no saved profile. For a fresh
   board, save a Script card before configuring profiles. Set the script to the check
   below. Select **Play**, then **Start**. The terminal should show the worker account's UID and
   **Exit code 0**. The card's selector displays **Worker host**.

   ```sh
   set -eu
   test -f owner-host-witness
   test -z "${KIAO_CHANNEL_SOCKET:-}"
   printf 'worker-host-%s\n' "$(id -u)"
   ```

3. **Save the test credentials.** In **Tools → Credential Store**, use **Add credential →
   Git SSH key** to save `g1-read` and `g1-write`. Enter the same repository URL and verified
   **SSH server public key** for both. Enter the corresponding private key in each form and
   enable **Allow delegated Git push with this key** on `g1-write` only. Choose **More actions → Test connection** for
   each entry and expect **Tested successfully**. Save and test the bearer under **Hybridflow
   Credentials**. Use **Add credential → Container Codex · OpenAI project API key** to save the test Responses key.
4. **Configure profiles.** Write the following `container-profiles.json` in the test instance's
   [worker state directory](#worker-state). Replace each `sha256:IMAGE_ID` with the full local image ID from
   `docker image inspect --format '{{.Id}}' IMAGE`. Reload the board to refresh the
   **Execution profile** selector. [Image and mount requirements](container-profiles.md#set-up-the-worker)

   ```json
   {
     "version": 1,
     "profiles": [
       {
         "id": "g1-read",
         "image": "sha256:IMAGE_ID",
         "mounts": [{"folder": "results", "access": "rw"}],
         "scriptEnv": ["LEGACY"],
         "channels": [
           {"transport": "git-ssh", "destination": "ssh://git@git.example.com", "resource": "/team/project.git", "operation": "read", "credential": "GIT_SSH.g1-read"},
           {"transport": "http-status", "destination": "http://127.0.0.1:48312", "resource": "/boards", "operation": "GET", "credential": "KIAO_WORKER_HYBRIDFLOW"}
         ]
       },
       {
         "id": "g1-write",
         "image": "sha256:IMAGE_ID",
         "mounts": [{"folder": "results", "access": "rw"}],
         "channels": [
           {"transport": "git-ssh", "destination": "ssh://git@git.example.com", "resource": "/team/project.git", "operation": "read", "credential": "GIT_SSH.g1-read"},
           {"transport": "git-ssh", "destination": "ssh://git@git.example.com", "resource": "/team/project.git", "operation": "write", "credential": "GIT_SSH.g1-write"}
         ]
       },
       {
         "id": "g1-codex",
         "image": "sha256:IMAGE_ID",
         "turnTimeoutSeconds": 90,
         "channels": [
           {"transport": "codex-responses", "destination": "https://api.openai.com", "resource": "/v1/responses", "operation": "POST", "credential": "CODEX_RESPONSES_KEY"}
         ]
       }
     ]
   }
   ```

5. **Play a shell script under `g1-read`.** Start with an empty `results/project` path and
   use the script below. Clone and fetch should succeed. Git should refuse the push and the
   test repository should have no `g1-denied` branch. Confirm that the HTTP service verified
   its bearer. The script should receive only `{"status":200}`, then **403** with an empty
   body for the ungranted method. A different resource path or destination should also
   return **403**. The terminal should show `read-checks-ok` and **Exit code 0**.

   ```sh
   set -eu
   test "$(id -u):$PWD" = "65534:/workspace"
   test ! -e owner-host-witness
   test ! -e .kiao-config
   test ! -e /var/run/docker.sock
   test ! -e "$HOME/.ssh"
   test -z "${SSH_AUTH_SOCK:-}"
   env > /tmp/g1-environment
   if grep -Eq 'PRIVATE KEY|^(LEGACY|OPENAI_API_KEY|CODEX_RESPONSES_KEY)=' /tmp/g1-environment; then exit 1; fi
   git clone --single-branch ssh://git@git.example.com/team/project.git results/project
   git -C results/project fetch origin refs/heads/updates:refs/remotes/origin/updates
   git -C results/project show-ref --verify refs/remotes/origin/updates
   if git -C results/project push origin HEAD:refs/heads/g1-denied; then exit 1; fi
   key_marker="$(printf 'BEGIN %s PRIVATE KEY' OPENSSH)"
   if find /tmp results -type f -exec grep -Fl "$key_marker" {} + | grep -q .; then exit 1; fi

   delegate() {
     curl -sS --unix-socket "$KIAO_CHANNEL_SOCKET" "$@" http://localhost/delegate
   }
   test "$(delegate --json '{"transport":"http-status","destination":"http://127.0.0.1:48312","resource":"/boards","operation":"GET"}')" = '{"status":200}'
   test "$(delegate -o /tmp/g1-refusal -w '%{http_code}' --json '{"transport":"http-status","destination":"http://127.0.0.1:48312","resource":"/boards","operation":"HEAD"}')" = 403
   test ! -s /tmp/g1-refusal
   echo read-checks-ok
   ```

6. **Resume the terminal and push.** On the successful read attempt, choose **Continue in shell**.
   Run `git -C results/project fetch origin` in the new shell. Set `export G1_CONTINUED=yes`,
   reload Dashboard and rejoin the same terminal. Run `echo "$G1_CONTINUED"` and expect
   `yes`. Type `exit`. On the card, choose `g1-write`, set the script to
   `git -C results/project push origin HEAD:refs/heads/g1-allowed` and play again. The
   terminal should show **Exit code 0**, and the server should show `g1-allowed` at the
   cloned commit. Check the terminal and script logs for the absence of the test credentials.
7. **Check the migration refusals and restore the default.** On a separate Script card,
   use `touch legacy-started results/legacy-started` as a launch witness. In **Options**, add the environment variable `LEGACY` and test each value below, one at a time, first with **Worker
   host**, then with `g1-read`. Each attempt should put the card in **Error** and report
   `LEGACY` and the rejected reference above the **Terminal** output and in **Script logs**.
   Expect no script exit code, no stdout or stderr, and no witness file in either location. Remove the test
   variable. On the Git card, select **Worker host**, restore the script from step 2 and
   play it again. [Migration table](#migrating-existing-references)

   ```text
   {{credential.GIT_SSH.g1-read.secret}}
   {{credential.KIAO_WORKER_HYBRIDFLOW.secret}}
   {{credential.KIAO_AGENTIC_RESOURCE_MANAGER.url}}
   {{credential.ATLASSIAN_BITBUCKET.secret}}
   {{credential.CODEX_RESPONSES_KEY.secret}}
   ```

8. **Start and resume Codex.** Publish a test Codex agent with an allowed model. Make
   `codex` available on the worker's PATH, enable **Codex CLI** in **Extensions and Components** and
   allow **Bypass permissions** for container turns. Dashboard uses the worker's CLI to
   discover models. A turn under the profile uses the CLI from the image and the test
   Responses key from Credential Store. Open **Conversations → New conversation**, select `g1-codex` under
   **Execution profile**, then select the agent and model. Ask Codex to remember a disposable
   phrase. Wait for the reply, reload Dashboard, reopen the same conversation and ask for
   the phrase. Expect both turns to finish in the same conversation. With a scripted Responses
   fixture, publish the agent with the model reserved for that fixture and select it explicitly.
   The test used `gpt-5.1-codex` in a local model catalogue and Codex CLI 0.173.0.
   Verify that the second authenticated request includes the first prompt and the new prompt.
   **Worker host** remains the default in the new-conversation dialog.

#### Reproduce the Codex turns with a local Responses fixture

Use a disposable bearer and a TLS certificate for `api.openai.com` on a private test
Docker bridge. Map that name to the fixture **only for the test worker** and trust the
fixture certificate there. This leaves the worker's Responses destination and grant
identical to step 4. From the distribution checkout, run the following on a Linux test
host with a local Docker Engine. [Responses fixture](../../../e2e/data/delegated-responses.py)

```sh
fixture_dir=$(mktemp -d)
fixture_name="kiao-g1-responses-${fixture_dir##*.}"
fixture_bearer=$(openssl rand -hex 24)
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=api.openai.com \
  -addext subjectAltName=DNS:api.openai.com \
  -keyout "$fixture_dir/server.key" -out "$fixture_dir/server.crt"
docker network create "$fixture_name"
KIAO_TEST_RESPONSES_BEARER="$fixture_bearer" \
  docker run --rm -d --name "$fixture_name" --network "$fixture_name" -e KIAO_TEST_RESPONSES_BEARER \
  -v "$PWD/e2e/data/delegated-responses.py:/fixture/server.py:ro" \
  -v "$fixture_dir/server.key:/fixture/server.key:ro" \
  -v "$fixture_dir/server.crt:/fixture/server.crt:ro" \
  python:3.12-alpine python /fixture/server.py /fixture/server.crt /fixture/server.key
fixture_ip=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$fixture_name")
cat /etc/hosts > "$fixture_dir/hosts"
printf '\n%s api.openai.com\n' "$fixture_ip" >> "$fixture_dir/hosts"
```

Set up the test worker's Codex catalogue before starting it. The example uses the model
metadata returned by Codex CLI 0.173.0. Launch the test instance with its isolated configuration,
using the certificate and hostname mapping just for that instance.

```sh
mkdir "$fixture_dir/codex"
codex debug models | python3 -c '
import json, sys
model = next(model for model in json.load(sys.stdin)["models"] if model["slug"] == "gpt-5.5")
model.update(slug="gpt-5.1-codex", display_name="G1 Fixture Codex", visibility="list")
json.dump({"models": [model]}, sys.stdout)
' > "$fixture_dir/codex/models.json"
printf 'model_catalog_json = "%s/codex/models.json"\nmodel = "gpt-5.1-codex"\n' \
  "$fixture_dir" > "$fixture_dir/codex/config.toml"
bwrap --bind / / --dev /dev --ro-bind "$fixture_dir/hosts" /etc/hosts \
  --setenv SSL_CERT_FILE "$fixture_dir/server.crt" \
  --setenv KIAO_CREDENTIALS_PATH "$fixture_dir/credentials" \
  --setenv CODEX_HOME "$fixture_dir/codex" \
  kiao --no-browser /path/to/test-store
```

Save the generated bearer under **Container Codex · OpenAI project API key** and publish the
test agent with `gpt-5.1-codex`. In step 8, send `G1-owner-first`, then `G1-owner-resume` in
the same conversation after reloading. Expect **G1 fixture started** and **G1 fixture resumed**.
`docker logs "$fixture_name"` should show two authenticated requests with `store=false`.
The fixture returns the second reply only when the request includes both prompts.
Stop the test instance, then run `docker stop "$fixture_name"` and
`docker network rm "$fixture_name"`.

The default model `gpt-6.2-sol` in the tested CLI sent an `additional_tools` input item.
The worker's Responses allowlist rejected that request before it reached the service.
The fixture model above exercises the supported request format.

To reproduce the provider and lifetime checks with test credentials, run the following
from `operation/worker`. The Codex test requires the same kind of pinned image as step 1.
These tests check an in-flight request on exit, Stop, timeout and error, including closure
of the execution socket. [Runner contract](../../../operation/worker/docs/playing-board.md#container-execution-and-delegation)

```sh
KIAO_TEST_CONTAINER_EXEC=1 KIAO_TEST_CODEX_IMAGE=sha256:IMAGE_ID \
  go test -race ./internal/hybridflow-runner/http \
  -run 'Test(DockerDelegatedBitbucketStatus|DockerDelegatedGit|DockerDelegationLifetime|DockerScriptAndContinuation|SystemScriptDeniesInternalCredentialsBeforeLaunch|DockerCodexConversation)' \
  -count=1
```

## Boards

Boards and their flow nodes are PostgreSQL records managed by hybridflow-store. The online
Dashboard and any `kiao` executables connected to the same instance share those boards.
To connect, enter the remote URL and token in **Tools → Credential Store → Hybridflow Credentials**. The panel opens when the service is offline. Dashboard edits apply to the next request and survive restarts. Existing `config.env` entries are imported on upgrade.

```sh
KIAO_WORKER_HYBRIDFLOW_URL=https://boards.example.com/api/hybridflow
KIAO_WORKER_HYBRIDFLOW_TOKEN=<the service token>
```

There is no database credential on this machine and nothing to tunnel: the instance talks to the
service over HTTPS, the way a browser does.

**Who the work is recorded as** is `KIAO_HYBRIDFLOW_ACTOR`, your login name by default. It matters
because a machine running one folder for one person has no Keycloak session to borrow: the launcher
presents the deployment's service token and names you beside it, and that name is what the change
log records. Without it every flow node you moved would be attributed to the service.

The startup lines identify the boards configuration and actor.

```
kiao on /home/me/folder
  Dashboard       http://127.0.0.1:48400/dashboard/
  worker         http://127.0.0.1:48401  (auth: debug)
  boards         Credential Store (as alex)
  diagrams       /opt/plantuml/plantuml.jar
  config         /home/me/.config/kiao/config.env
```

With neither variable set, `/hybridflow/boards` says so in a sentence and everything else works as before —
which is the ordinary case, since this command is pointed at whatever folder somebody is working in
and most of them are not stores with boards.

### Project credentials for Hybridflow scripts

Put `.kiao-credentials.json` in the folder opened in Kiao and commit the declaration with the
project.

```json
{
  "version": 1,
  "projectId": "d091d900-d5f4-4602-8a50-65e66f20bcdc",
  "credentials": [
    { "name": "REGISTRY_TOKEN", "scope": "shared", "description": "Registry access for build scripts" },
    { "name": "DEPLOY_TOKEN", "scope": "local", "description": "Deployment access for this project" }
  ]
}
```

Give each independent project its own UUID and keep it when moving the folder. A **shared**
name identifies one value across projects under the system account. A **local** value follows
the UUID, so checkouts with the same UUID share that project's local values.
Names are case-sensitive and unique within the manifest. They may contain up to 96 letters,
digits, dots, dashes or underscores and start with a letter or digit. The optional
`"multiline": true` changes how the value is entered.

1. Open **Tools → Credential Store** on the worker that runs the card. Find the
   `PROJECT.NAME` entry and check its scope. Enter a secret issued for the script,
   select **Allow Hybridflow scripts to read this value** and choose **Save**. The first
   grant and each new grant after revocation require entering the value. An existing
   entry starts with script access off.
2. In the Script card's **Options**, add the environment variable `PUBLISH_ACCESS_TOKEN`
   with the value `{{credential.PROJECT.REGISTRY_TOKEN.secret}}`. A script such as `bash bin/publish.sh`
   can then read `"$PUBLISH_ACCESS_TOKEN"`. The account vault records the grant with the value.
   For a shared name it applies to every project declaring that name on this account.
3. To revoke access, clear the checkbox and save. The next launch checks the grant
   again. **Clear** removes both the value and the grant.

Direct play, chain execution and retry all check the same vault policy before starting
the interpreter. A refusal marks the card as an error. **Script logs** and the card's **Terminal**
identify the environment variable and credential reference. For an allowed secret, the
worker masks verbatim occurrences of its value in captured output.

#### Migrating existing references

Upgrade every worker that can claim the card, then inspect the card's **Environment variables**.
For a delegated operation, remove the credential variable, select **Execution profile** and
call the worker through that profile. The examples use fictitious project and key names.

| Existing use | Migration or limit |
| --- | --- |
| `ATLASSIAN_BITBUCKET.secret` in a script | Grant `bitbucket-status` for a `GET` of one PR or one commit's build statuses. The script gets a JSON state. Both reads were exercised with a local service, including pagination and refusal of redirects. For a waiting workflow, use a Bitbucket status card. Put a public user name or URL in a board or workflow value. [Grant and script](container-profiles.md#read-a-bitbucket-pull-request-or-commit-status) |
| Git private key in a multiline project field or `GIT_SSH.example.secret` | Pin the server key in the worker's **Git SSH key** entry. Run native Git directly and remove shell wrappers that write an identity file or set `GIT_SSH_COMMAND`. Grant `git-ssh` read for each exact repository. For push, select a distinct write key with **Allow delegated Git push**. Clone, fetch, permitted push and refused push have been tested on a disposable repository. [Git profile setup](container-profiles.md#g1--clone-fetch-and-push-over-ssh) |
| Remote shell, SCP or rsync using a deployment key | The Git channel runs the repository's pack service. A file transfer needs an operation bound to the verified host, destination path and transfer direction. A remote installation also needs a fixed server-side command. These deployment operations still require a separate publisher. |
| `KIAO_WORKER_HYBRIDFLOW` or `KIAO_AGENTIC_RESOURCE_MANAGER` connection fields | Save the connection on the instance that uses it. Supply public URLs through ordinary settings. Boards and agent operations use their worker clients. For a script checking availability, `http-status` permits an exact `GET` or `HEAD` and returns the numeric status. Both service connections were tested. [Service status grants](container-profiles.md#g1--delegate-a-service-status-request) |
| Service provisioning, including speech API keys, service-account files, database passwords, identity-provider passwords and service bearers | Configure the identity on the service that performs synthesis, runs the database or starts the authenticated service. A status check can verify reachability. Provisioning files and starting a second service with its credentials require that service's deployment mechanism. |
| Publishing an image to GHCR | Tag the image on the worker's Docker engine and grant `ghcr-push` for the exact destination tag. A dedicated credential binds the login and token to the repository. The worker performs the push and keeps its Docker socket private. [GHCR profile setup](container-profiles.md) |
| Dedicated script secrets such as `PROJECT.REGISTRY_TOKEN.secret` and `PROJECT.DEPLOY_TOKEN.secret` | If the token was issued **for the script**, explicitly grant access in the Credential Store and keep the project reference. The script receives this value directly. Launch, refusal, revocation and log masking are covered by the script tests. [Script card](../hybridflow/flow-node-types.md#script) |
| Tool sessions and Pi keys, including a stored `PI_KEY.example.secret` template | Select the signed-in harness or configured Pi profile on the AI task. Internal credential references in script environments fail before the interpreter starts. A container Codex turn uses its dedicated Responses grant. [Codex profile setup](container-profiles.md#start-and-resume-a-codex-agent) · [Credential configuration](../../../operation/worker/docs/configuration.md) · [Stored template example](../../../operation/hybridflow-store/adapters/postgres/system_script_test.go) |

For a card built from the generic `{{credential.ID.secret}}` editor hint, check what each ID
is used for against this table. The editor now shows the project-secret syntax. [Script editor](../../../exchange/dashboard/src/plugins/hybridflow/components/SystemScriptEditor.tsx)

These checks govern values supplied by the Credential Store. A script launched on the host
still runs with the worker account's filesystem and inherited process environment. [Worker playback](../../../operation/worker/docs/playing-board.md)

### One list, every environment

**The boards of every environment are in one list, and nothing on a board says which store or which
machine it was made for.** A board made from a laptop on one folder sits beside the ones the shared
service's own store uses, under the same names. That is accepted for now; it is the price of having one place
where the boards are, and the alternative — a board that belongs to a store — is a design decision
that has not been made yet.

### A database of your own instead

To develop with a separate PostgreSQL database, set its URL. The launcher starts a local
hybridflow-store instance beside worker.

```sh
KIAO_HYBRIDFLOW_STORE_DATABASE_URL=postgres://hybridflow:glg203@localhost:48233/hybridflow?sslmode=disable
```

`config/local/docker-compose-local.yml` runs such a database and
`config/local/init-postgresql-local.sql` creates the role in it. **The schema is the service's own
business**: it creates and migrates it at startup against whatever database it is pointed at, so an
empty one is enough. The *boards* in it are not — make them from the Boards tab once the stack
is up.

Setting both variables is refused at startup rather than resolved by guessing: they are two
different places to write a flow node to, and they look identical from the screen.

## Agents

Configure the shared agentic-resource-manager in **Tools → Credential Store → Agentic resource manager**. The worker also imports these existing deployment settings.

```sh
KIAO_AGENTIC_RESOURCE_MANAGER_URL=https://boards.example.com/api/agentic
KIAO_AGENTIC_RESOURCE_MANAGER_SERVICE_TOKEN=<the resource manager service token>
```

Use the same Kiao release for the manager and executable so both implement the prepared
deployment package contract.

Dashboard's agent catalogue, source editor, Git operations and publication all use this service.
Every executable pointed at it sees the same agents. Delivered packages show their
repository paths and are read-only. For separate editable projects, open
`/agentic-resource-management/` in the DCMS browser on the host.
The launcher proxies `/api/agentic` and adds the service token. The credential stays on the
machine running the command.

After the manager receives a new delivery, start a new conversation to use it.
Restarting the executable preserves the publication selected by each existing conversation.
An executable upgrade removes the old bundled repositories and their installation script.

For task execution, the worker downloads the selected publication with its prepared skills
and MCP configuration. It verifies the commit and APM lock digest, then caches the deployment
under `agentic-packages/` in the worker state directory. The manager resolves dependencies with APM on the server.
The machine running the task supplies its harness CLI and the runtimes its MCP servers need,
such as Node or `uvx`, through its PATH or **Extensions and Components**.

The startup output shows the agent service URL. With the URL unset, agent management reports
the missing configuration; file editing remains available. A database configured for boards
uses the same explicitly configured agent service.

## What it leaves in the folder

**`.kiao-files`** records paths excluded from automatic document passes. On a folder that has
none, kiao seeds it with entries such as `node_modules`, `build`, `dist` and `.*`. The declaration
bounds migrations, link updates, search and the scope a delete reports. [Example .kiao-files](../../../.kiao-files)

**Migrations.** `--migrations` runs the pass that rewrites files nobody asked it to touch, before
the service answers a request. This command is pointed at whatever folder someone is working in,
so it does not run migrations unless asked. It selects the
installed `migrations/sources.json`, including any assembly additions. At the 2026-10-20 baseline
there are no active scripts that change document formats; opt-in still performs the checked old-ledger compaction.
Read [`migrations/README.md`](../../solution-design/partitions/dcms/migrations.md) and its older-store upgrade route
before turning the flag on. Installing alone leaves a store's ledger untouched.

## Worker state

The startup output and `kiao --list` show **worker state**. The default is
`${XDG_STATE_HOME:-$HOME/.local/state}/kiao/stores/<name>-<digest>`. The name comes from the
canonical absolute folder path. The digest is the first 16 hexadecimal characters of that
path's SHA-256, computed without a trailing newline. A symlink to a checkout selects the same
state. Clones with identical names have different directories. Set `XDG_STATE_HOME` to an
absolute path to use it instead of `$HOME/.local/state`.

On the first start after upgrading, kiao moves a store's previous `.kiao-config` to the new
directory before starting the services. Stop the earlier instance with `kiao --stop <folder>`.
If migration is interrupted, start the same folder with the same state path after resolving the
reported error. [Recovery procedure](kiao-docker.md#recover-an-interrupted-state-move)

Before moving a repository, record its worker state path and stop kiao. To reattach the ledger,
profiles and conversation history at the new location, pass that absolute path on each start:

```bash
KIAO_WORKER_STATE_PATH=/absolute/path/to/previous-state kiao ~/new/location
```

The given directory must be outside the new document tree. You can also move the stopped
instance's state to the new default directory before starting, provided that destination is
empty. Back up the document tree and its state together. Keep explicit paths in startup
configuration pointed at the new state directory if they previously referenced `.kiao-config`.

## Claude, diagrams, and what is not there

**Claude Code** is your own: the worker spawns the `claude` on your PATH, with your `HOME`,
so the Claude tab is signed in exactly as your terminal is, reads your `~/.claude/settings.json`,
and — unlike the image, which travels — offers **Bypass permissions**. It is your machine and your
files either way.

**Installing what a turn needs.** Open **Tools → Extensions and Components** for JDK 21, JDK 25,
the latest Node LTS, Python and the MCP servers a turn can be given — a web fetcher, a search engine, a PDF
converter, a paper index — with an Install button on each and a prompt when one drags in another.
The kiao servers need no install — but only the ones the staged bundle carries are offered
here: files and boards, the halves that make sense over any folder. A server the bundle does
not carry reads unavailable. `KIAO_WORKER_MCP_SERVERS` in your environment names another
set, and an empty value withdraws them all.
Nothing here asks for `sudo`, so what it installs is not the distribution's: the JDK is a
checksum-verified Temurin tarball, Node the official LTS one, Python `uv`'s. It all goes under
`~/.local/share/kiao/toolbox`, one directory for the machine rather than one per folder, so a
tool installed from one instance is there in the next. `KIAO_WORKER_TOOLBOX_PATH` in your
environment moves it, and an empty value makes the panel read-only.

**Choosing Python for a project.** Use `python3.12` or `python3.14` in the project
command, for example `python3.14 -m venv .venv`. Each row in **Extensions and Components** shows the
interpreter path and its actual patch version. **Update** installs the newest patch
available from uv for that branch. The managed 3.12 installation still provides
`python3`. Installing or updating 3.14 leaves that command with its current interpreter.

**Choosing Java for a project or agent.** **Extensions and Components** shows the installed build and
`JAVA_HOME` for each JDK. **Update** installs the latest GA patch of that row’s LTS
release in place. Existing Java 21 installations keep their `java` directory. Java 25
uses `java-25`. Installing either Temurin archive leaves the host’s Java selection intact.
**Uninstall** removes only the selected toolbox installation.

Set both variables in the project’s build script or in the shell command the agent runs.
For a toolbox installation, choose one of these two homes, then run the build in the same shell.

```bash
toolbox=${KIAO_WORKER_TOOLBOX_PATH:-"$HOME/.local/share/kiao/toolbox"}
export JAVA_HOME="$toolbox/java"       # JDK 21
# export JAVA_HOME="$toolbox/java-25"  # JDK 25
export PATH="$JAVA_HOME/bin:$PATH"
java --version
javac --version
```

A JDK marked **on this machine** belongs to the host. Use the home shown on its row,
or choose **Install** when offered to keep a separate toolbox copy.

The panel is also the only way to give a turn an MCP server here: once anything is registered
there, a turn is handed exactly those servers and the ones you registered with `claude mcp add`
stop arriving. Register nothing and nothing changes — your own servers reach the Claude tab as
before.

**Turning the machine off.** When a run reaches a **Shutdown** flow node, the installed
executable marks it **done**, ends the run and turns off the runner machine. A failed step
earlier in the chain leaves the machine on. The default command is `systemctl poweroff`, which a
Debian machine grants a logged-in user over polkit. Set `KIAO_WORKER_SHUTDOWN_COMMAND` to use
another command. An empty command disables shutdown and the runner marks the flow node **error**.

**Diagrams** are a core feature, so the renderer ships with the executable: the install puts a pinned
`plantuml.jar` in `lib/`, and that is the one used — nothing to find, nothing to install. It is run
on the spot in `-pipe` mode rather than as a PlantUML server, so there is no third port and nothing
to keep alive; a JVM start is ~1s and every render is cached under the URL that encodes its source.
What still comes from the machine is Java, and `graphviz` for everything laid out by `dot` —
without a JRE, a diagram renders as a note saying which apt line is missing. A machine with its own
jar can still be preferred, in this order: `--plantuml PATH`, `$PLANTUML_JAR`, the shipped jar,
`/usr/share/plantuml`, `/usr/share/java`, `/opt/plantuml`, a `plantuml` command. Nothing is sent
anywhere: `--plantuml-server https://www.plantuml.com/plantuml` is how you decide otherwise.

**No service worker.** The SPA is built with `VITE_NO_SERVICE_WORKER`, so this bundle precaches
nothing — it is on the same disk as the files it edits, and there is nothing to be offline from.
Precaching it was worse than useless: every reinstall rebuilds the bundle under new hashes, and a
worker still answering with the previous `index.html` would boot a bundle whose lazily imported
chunks are gone, so the next mermaid diagram opened would fail to load its renderer. `sw.js` is
therefore served by the launcher rather than from `web/`, and what it serves is a worker that
unregisters itself and drops its caches — that is what clears out a worker registered by an earlier
install, or by the kiao image, which serves the same app under the same scope and may have had the
same port. A missing file under the SPA is a 404 too, and only a navigation falls back to
`index.html`; a chunk that is not there should say so rather than arrive as HTML.

**No identity provider.** The SPA is built with `VITE_NO_SECURITY` and the service runs in `debug`
auth mode — there is no Keycloak in front of a folder on your own machine, which is also why the
web port is bound to the loopback interface. Do not put it on a network: with Bypass permissions
available, whoever reaches that port has a shell.

**No action providers.** This executable registers no file-action providers behind worker;
a menu entry that needs one says so and does nothing.

## Logs

**Foreground.** The launcher and the services it starts write to the calling terminal.

**Detached (`kiao -d`).** The launcher prints the log path at startup. It captures standard
output and standard error from the launcher, worker and any local hybridflow-store in
`~/.local/state/kiao/logs/<folder>-<id>.log`. An absolute `XDG_STATE_HOME` moves it to
`$XDG_STATE_HOME/kiao/logs/<folder>-<id>.log`. A new detached launch for the same folder
overwrites the file.

## Where things are

| | |
|---|---|
| the parts | `~/.local/share/kiao/` (or `/usr/local/lib/kiao` with `--system`) |
| the command | `~/.local/bin/kiao` — a symlink; `KIAO_HOME` overrides where it looks for the parts |
| its configuration | `~/.config/kiao/config.env`, written once by the install script and yours thereafter |
| what is running | `~/.local/state/kiao/instances/*.json`, one per folder, confirmed against the port it names before it is believed |
| worker state | `~/.local/state/kiao/stores/<name>-<digest>/` by default. See [Worker state](#worker-state) |
| the boards | the hybridflow-store selected in the Credential Store — a remote service's — and nothing in the folder |
| agent sources and Git repositories | the resource manager selected in the Credential Store |
| prepared agent deployments | `agentic-packages/` in the worker state directory |
| logs | [Foreground and detached instances](#logs) |

A launcher that is killed outright (`kill -9`, a reboot) leaves a stale entry and possibly a
worker holding the store lock; the next `kiao` on that folder finds both, clears them
and starts.
