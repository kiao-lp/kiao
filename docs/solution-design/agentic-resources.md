---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Agentic resources

Read for publication contracts, package delivery and storage audits. [Resource flows](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/agentic-resources.md).

## Runtime responsibilities

**Catalogued packages** live in the application repository. Delivery selects their
sources and verifies their locks. The manager serves the resulting publications by agent
ID and commit. Dashboard displays their repository paths, dependencies and files read-only.

**Separate editable projects** can also live on the manager. Dashboard edits those working
trees through its `hybridflow/agentic-resources/` module. On the host, the DCMS file browser
opens them under `/agentic-resource-management/`. The manager discovers these on catalogue
reads. A delivered name or agent ID takes priority over an older local copy.

Workers own **installed execution packages** and harness launch. hybridflow-store owns **task
references** and **execution provenance** in PostgreSQL; it resolves agent identities through the
manager. Workers and hybridflow-store select the manager with
`KIAO_AGENTIC_RESOURCE_MANAGER_URL` and `KIAO_AGENTIC_RESOURCE_MANAGER_SERVICE_TOKEN`.
Dashboard uses same-origin `/api/agentic`; the worker offers an authenticated proxy at
`/agentic-resources-api/`, and hybridflow-store retains forwarding agent routes.

## Publication and references

Use [the publication procedure](/agentic-resources/skill-kiao-agentic-resources/references/kiao.md) for source edits and releases. `agent.json` holds
identity and supported `harnesses`. `apm.yml` and its lock hold the selected resources. A
publication fixes the source snapshot used by a conversation and its turns. The task or
conversation specifies execution choices through the agent picker and reasoning effort controls.

For separate projects, **task references survive clone deletion** (`settings.agent`). Confirmation covers missing or
unreachable remotes, local changes and unpushed refs, and expires when repository state changes.
Reimporting the repository restores its stable agent identity. Agent selection belongs to task
definition.

## Package delivery and harness binding

**Publication snapshots** carry the APM version, instructions from the native definition,
the commit, source path for delivered packages, lock digest and any captured dependency commits. A conversation retains its
selected publication. Historical snapshots with a Git tag recover their APM version from that tag.
The worker binds the publication to the selected harness and Pi profile. Codex, Claude Code,
Pi and Mistral Vibe receive the same package instructions and skill catalogue.
Each driver supplies them in the format its harness consumes. The selected model or Pi profile
and the resolved effort are captured with the conversation. The worker supplies the harness
default when the selection and agent publication leave the model unset.

For a separate editable project, **Use local draft** in **New conversation** captures the agent definition and installs its current
APM dependencies in a staging directory. The manager resolves local links against the resource
working trees. The worker verifies and saves the prepared package before creating the conversation.
Each turn uses that saved package. Start another draft conversation to try subsequent edits.

For a **task turn**, package delivery precedes provenance recording and harness launch:

```mermaid
sequenceDiagram
    participant W as Worker
    participant M as Resource manager
    participant A as APM and dependency sources
    participant B as hybridflow-store
    participant H as Harness
    W->>W: Select conversation publication and verify the installed digest
    opt Worker cache missing or damaged
        W->>M: GET /agents/{id}/packages/{commit}
        opt Manager package cache miss
            M->>M: git archive published commit into temporary source tree
            M->>A: apm install --frozen --trust-transitive-mcp --root deployment
            A-->>M: Locked dependencies, skill projections and MCP configuration
            M->>M: Cache package and remove temporary trees
        end
        M-->>W: apm-deployment-v1 package
        W->>W: Verify commit, lock and file digests, then install a read-only tree
    end
    W->>W: Use prepared instructions, skill catalogue and MCP bindings
    W->>B: Record task_execution with publication and effective configuration
    B-->>W: Execution recorded
    W->>W: Verify the package again after MCP checks
    W->>H: Spawn in the working directory with instructions, skill paths and rendered MCP config
```

The worker reads `.mcp.json`, resolves packaged `kiao-mcp-*` commands to
`apm_modules/**/runtime/server.mjs` and supplies per-turn callback credentials. The task machine
provides Node and its harness CLI. Native adapters render the instructions and MCP configuration;
they do not move the agent repository into a harness home. Task execution records are available at
`/boards/{handle}/flow-nodes/{id}/executions`.

If preparation fails, the task or conversation identifies the agent version and reports the
dependency, its requested ref and the Git or APM cause when available. **Prepare dependencies**
retries the publication captured by that turn. After it succeeds, the user can retry the task or
resend the message. A broken publication lock requires a new release.

The Agentic resources guide explains the
package editor’s draft, publication and preparation controls.

See [worker package integrity and recovery](/operation/worker/docs/execution-packages.md) for allowed writes, digest verification and quarantine.

### What reaches the model

**Installation** and **compilation** produce files. With the [catalogue](../../agentic-resources.json)'s
APM 0.39.1, [install](https://microsoft.github.io/apm/reference/cli/install/) materializes
dependencies under `apm_modules/` and projects resources for the selected targets. Two
instructions with the same filename can compete for one `.claude/rules/` path.
[Compile](https://microsoft.github.io/apm/reference/cli/compile/) can generate `AGENTS.md`
and a `CLAUDE.md` import in an editable agent repository. Placement depends on files in
that repository. For example, a Go rule can land at its root when it contains no Go files.

**Turn preparation** uses the selected snapshot and its verified deployment. The
[manager](../../operation/agentic-resource-manager/adapters/filesystem/deployment.go)
includes the agent's own `.apm/instructions/*.instructions.md` from the draft, archived
commit or delivered source directory. APM already includes the dependency originals.
The [worker](../../operation/worker/internal/hybridflow-runner/boards/agent_instructions.go)
assembles the following context at the first turn and on resume.

1. **Persona** comes from the selected `.apm/agents/*.agent.md` body in
   `agentVersion.instructions`. Dependency agent definitions stay out of the prompt.
2. **General instructions** follow in filename order, first for the agent and then for
   installed module roots in path order. The worker stops at each module's `apm.yml`.
   It strips YAML front matter, normalizes line endings and outer whitespace, and
   includes identical general bodies once. Distinct texts with the same filename survive.
3. **Scoped instructions** appear as a glob and an absolute path to read only for
   matching files. The model performs this lookup. The worker has no list of the files
   a task will touch. Missing or empty `applyTo`, `**` and `**/*` are general.
   YAML lists and comma-separated globs are alternatives. A universal alternative
   makes the rule general. An invalid YAML header stops preparation.
4. **Skills** appear once per name, with a description and absolute `SKILL.md` path
   from `.agents/skills/` or `.claude/skills/`, in that order. Skill bodies stay on disk until consulted.
   Selecting an individual skill from another package does not import that package's
   general instructions. See [instruction and skill selection](/agentic-resources/skill-kiao-agentic-resources/references/apm.md#personas-instructions-and-skills).

The [runner](../../operation/worker/internal/hybridflow-runner/turns/preparation.go)
uses this context in place of the bare persona. It translates package paths for
container execution. It leaves compiled context and projected rules in their own trees.
The harness starts in the conversation's working directory, where it can independently
load project or user configuration. The one-copy guarantee covers KIAO's package input.

A saved draft retains the files captured at creation. A publication stays pinned to its
agent ID and commit, even after a newer release. A cached package can only provide
the rules it contains. For example, a draft saved without its local sources needs a
new draft conversation to pick them up. The worker never fills gaps from a live checkout.

### MCP diagnostics

**Diagnostics** in the package editor checks the selected agent draft or publication on the
Dashboard's worker. Before a turn, the executing worker checks the conversation's package again.
It resolves the commands and checks `initialize` and `tools/list` over stdio or streamable HTTP.
The checks run in parallel with a 12-second deadline. The runner delivers the available servers
and adds the failure reasons to the agent's instructions.

The worker sets `KIAO_MCP_DIAGNOSTIC=1` for stdio checks. Each KIAO MCP entry point supplies its own
read-only dependency checks and reports failures on stderr. The worker includes the relevant stderr
in the diagnostic and revokes the check's callback token when it finishes. During a turn, a stdio
server exit returns an MCP tool error for each outstanding call. The relay keeps the connection open
so the harness can continue the turn.

## Storage inventory

**Storage is per host**: manager paths are on the manager machine, worker paths on
each execution machine. `<agent-repo>` is a repository under an agent root. The worker uses
`KIAO_WORKER_STATE_PATH` for `<state>` and `KIAO_WORKER_DCMS_ROOT` for `<dcms-root>`.
Relative manager paths resolve against its working directory.
Worker state locations

| Data and owner | Physical location | Path selection and audit evidence |
| --- | --- | --- |
| **Delivered packages** — manager | `catalogue.json`, `sources/<path>/`, `packages/<name>/deployment/` | `KIAO_AGENTIC_SNAPSHOT` selects the delivery root. Paths in this index are relative to the selected repository. |
| **Standalone sources and releases** — Git remote | Repository URL in each clone's `.git/config` | Git remote configuration; optional, no KIAO storage variable. Inspect remote refs as well as local tags. |
| **Agent working trees and history** — manager | `<agent-root>/<repository>/`, including `.git/`, `agent.json`, `.apm/agents/*.agent.md`, `apm.yml` | `KIAO_AGENTIC_RESOURCES_PATH` selects the directory for discovery and new clones, default `agentic-resources` under the manager's working directory. |
| **Skill and MCP source repositories** — manager | `<dependency-root>/skill-*/SKILL.md` and companion files; `<dependency-root>/mcp-*/apm.yml`, typically `runtime/server.mjs` | `KIAO_AGENTIC_DEPENDENCIES_PATH` selects one directory. Resource discovery also scans the agent directory. |
| **Captured local dependency sources** — manager | `<agent-repo>/.apm/resources/<name>/`, `<agent-repo>/kiao.lock.json` | Fixed below the agent repository; lock records source commits. These copies are committed with the agent. |
| **Temporary local dependency choices** — manager | `kiao-local-dependencies.json` in the agent clone’s Git metadata | Use `git rev-parse --git-path kiao-local-dependencies.json` in the agent checkout. |
| **Native agent projections** — manager | `<agent-repo>/.claude/agents/*.md`, `.codex/agents/*.toml`; `AGENTS.md` when context compilation emits it | Generated by APM install/compile for the declared targets. The worker reads the selected persona from the snapshot and rules from the package. |
| **Resolved dependencies and projections** — manager | `<agent-repo>/apm_modules/`, `apm.lock.yaml`, `.agents/skills/`, `.claude/skills/`, `.mcp.json` | Manifest/targets select projections; lock lists deployed files. `apm_modules/` is ignored in newly created repositories. |
| **APM cache** — APM process | On Linux, `${XDG_CACHE_HOME:-$HOME/.cache}/apm/` holds Git objects and checkouts in `git/db_v1/` and `git/checkouts_v1/`, HTTP responses in `http_v1/` and deployed file bytes in `deploy_v1/`. | APM 0.39.1 reads `APM_CACHE_DIR` from the manager environment to override the root. `APM_NO_CACHE=1` disables persistent cache reuse. |
| **Prepared publication packages** — manager | `<cache>/<sha256>.json`, containing the deployment's base64 file map | `KIAO_AGENTIC_RESOURCE_MANAGER_CACHE`, default `<agent-root>/.cache`. Filename hashes `apm-deployment-v1:<agent-id>:<commit>`. |
| **Package preparation trees** — manager | `<temp>/kiao-agent-deployment-*/source/` and `deployment/` | OS temporary directory (`TMPDIR` on Unix); removed after preparation. The source comes from the published commit, independently of draft edits. |
| **Installed deployment and reuse metadata** — worker | `<state>/agentic-packages/<commit-or-draft-id>-<key>/deployment/` and sibling JSON | `KIAO_WORKER_STATE_PATH`. The key derives from the state path, agent ID, commit or draft ID, lock digest, Node setting and worker URL. Metadata records the file-tree digest. |
| **Package rules, skills and tool files** — worker | Within that `deployment/`: `.apm/instructions/`, `.agents/skills/`, `.claude/skills/`, `.mcp.json`, `apm_modules/`, `apm.lock.yaml` | Package file map and original committed lock. Reuse verifies the file-tree digest. |
| **Draft recovery source** — worker | `<state>/agentic-packages/<draft-id>.draft.json` | The original file map and its digest, saved before the conversation starts. |
| **Displaced deployment** — worker | `<state>/agentic-packages/.quarantine-<cache-name>-*/` | The tree replaced during repair. The worker logs the path and verified digest. |
| **Packaged MCP tool-call logs** — worker | `<state>/logs/kiao-mcp/<commit-or-draft-id>-<key>/YYYY-MM-DD.jsonl` | The worker sets `KIAO_MCP_LOG_DIR` for stdio servers from the package. |
| **Conversation agent snapshot** — worker | `<state>/conversations/<id>/meta.json` (`agentVersion`), with effective instructions in `transcript.jsonl` | `KIAO_WORKER_STATE_PATH` retains the selected agent configuration independently of the current catalogue. |
| **Harness model preferences** — worker | `<state>/harness-models/<harness>.json` | Per-harness choices and defaults |
| **Task selection and execution provenance** — hybridflow-store | PostgreSQL `task` holds agent, harness, model and Pi profile. Immutable `task_execution` holds agent repository/commit and effective execution settings. | `KIAO_HYBRIDFLOW_STORE_DATABASE_URL` |

**Harness input files** are adapter-specific derivatives; their roots follow `<state>` or the OS
temporary directory (`TMPDIR` on Unix):

| Harness | Instructions and MCP binding | Files written for execution |
| --- | --- | --- |
| Claude | `--append-system-prompt` and `--mcp-config` | `<state>/mcp/<digest>.json`; reused by content and swept at startup. |
| Codex | `-c developer_instructions=…` and MCP `-c` options | No agent installation file; configuration travels in process arguments. |
| Pi | `--append-system-prompt` and staged `PI_CODING_AGENT_DIR` | `<state>/pi-runs/turn-*/instructions.md`, `mcp.json` and bridge/configuration files; removed after the turn. |
| Mistral Vibe | Private `VIBE_HOME` and ACP session MCP configuration | Per-turn `AGENTS.md` and `config.toml`. |

## Catalogue delivery

The [catalogue](../../agentic-resources.json) uses schema version 2. Each entry provides
a unique name, a kind and a **path relative to the catalogue**. For example, the agent
`agent-developer` lives at `agentic-resources/agent-developer`. Its ID matches `agent.json`.
A path may contain several directory levels. Packages cannot overlap, traverse symlinks or
leave the project. A package may own internal skills.

The [staging script](../../bin/agentic-resources.py) reads each selected project at the
same Git commit. It exports only the listed packages. APM dependencies resolve relative
to their consuming manifest. Every dependency must resolve inside the selected packages.
For both locking and replay, the script gives inherited packages outside the agent
a direct relative path in a temporary manifest. This keeps APM's build-directory
paths out of the lock. The exported sources retain their declared dependencies.
[Lock procedure](../../bin/README.md#develop-a-catalogued-agent)

Delivery runs APM with `--frozen` in a fresh directory beside each source package. It
retains the committed lock in the deployment and removes APM's installation identity.
The manager checks the commit, versions, package paths, agent identities and matching
locks before serving the catalogue. An agent's version comes from `apm.yml`. The same
commit can publish several agents with the same version. Separate projects continue
to use their own release tags.

The local launcher builds a temporary delivery. The image includes a delivery at
`/opt/kiao/agentic-snapshot`. An external manager serves its own delivery to all clients.
`KIAO_AGENTIC_RESOURCES_ROOT` selects the editable workspace, by default
`<dcms-root>/agentic-resource-management/` in the local launcher and image. Its
`.gitignore` and `.kiao-files` keep local drafts out of store commits and migrations.

[Legacy skill retirement](/operation/worker/docs/execution-packages.md#legacy-skill-retirement) describes startup handling on the worker.

For path and key calculations, read [manager package assembly](/operation/agentic-resource-manager/adapters/filesystem/deployment.go),
[cache storage](/operation/agentic-resource-manager/adapters/cache/cache.go) and
[worker installation](/operation/worker/internal/hybridflow-runner/boards/agent_package_cache.go).
See the [source-to-execution audit](/agentic-resources/skill-kiao-agentic-resources/references/kiao.md#source-to-execution-audit).
