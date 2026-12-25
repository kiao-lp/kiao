---
document:
  status: APPROVED
  role: PRIMARY_SOURCE
---

# Microsoft Agent Package Manager

APM resolves packages from Git repositories, subdirectories or local directories and installs
their primitives for the selected **harnesses**, such as Codex or Claude Code. A package can
carry skills, instructions, prompts, agent definitions and MCP server declarations. APM resolves
transitive dependencies as part of the install.
[How APM works](https://microsoft.github.io/apm/concepts/how-apm-works/)

## Source, manifest and install output

| Source or output | Purpose |
| --- | --- |
| `apm.yml` | Declares the package name and version, dependency sources, their requested refs and optional harness targets. |
| `.apm/` | Holds authored primitives such as `.apm/agents/*.agent.md`, `.apm/instructions/*.instructions.md` and `.apm/skills/<name>/SKILL.md`. A single-skill Git package can also put `SKILL.md` beside `apm.yml`. Keep support files beside the skill and link to them relatively. |
| `apm.lock.yaml` | Records the resolved dependency graph, including Git commit IDs, local content hashes and deployed file hashes where applicable. Commit the generated lock when the project has dependencies to replay. |
| `apm_modules/` and harness paths | APM downloads dependencies into `apm_modules/` and projects resources into paths such as `.agents/skills/` and `.claude/skills/`. Apply edits to the authored sources and regenerate the projections. |

[Package authoring](https://microsoft.github.io/apm/producer/create-a-package/) ·
[Lockfile format](https://microsoft.github.io/apm/reference/lockfile-spec/)

## Resolve and verify a dependency

Declare APM package sources in `dependencies.apm`. This consumer requests a sibling package for
Codex and Claude Code.

```yaml
name: resource-consumer
version: 0.1.0
targets: [codex, claude]
dependencies:
  apm:
    - alias: kiao-agentic-resources
      path: ../skill-kiao-agentic-resources
```

For an external Git dependency use an **exact tag** for a named release or a **full commit SHA** for an exact revision.
A branch or an omitted ref follows a moving Git source on resolution. The optional `alias`
names this dependency in the consumer. A relative `path:` entry, such as
`path: ../skill-example`, resolves against the declaring package. For a local test of a committed
single-skill package, export the tree with `git archive` and point `path:` at the export. APM
deploys the companion files from that directory along with `SKILL.md`. `dependencies.mcp`
declares MCP servers. A Git package that ships an MCP server can itself be listed under
`dependencies.apm`.
[Dependency formats](https://microsoft.github.io/apm/consumer/install-packages/)

1. Run **`apm install`** from the consumer. It resolves new or changed requests and generally
   reuses compatible Git pins from the lock. To adopt a different exact tag, change the ref and
   reinstall. Use `apm update` to deliberately resolve newer commits for mutable refs.
2. Run **`apm compile`** when the project needs generated context such as `AGENTS.md` or
   `CLAUDE.md`. Check the deployed paths and review the manifest and lock diff.
3. In a clean copy of the consumer, run **`apm install --frozen`** to check that the committed
   manifest and lock replay together. Frozen mode keeps the lock fixed and reports mismatched
   requests or unavailable pins. Regenerate the lock from the manifest in the editable source.

[Install command](https://microsoft.github.io/apm/reference/cli/install/) ·
[Compile command](https://microsoft.github.io/apm/reference/cli/compile/)

## Release a standalone Git package

Set `version` to `MAJOR.MINOR.PATCH` in `apm.yml`, commit the sources and applicable lock, and
tag that commit `vMAJOR.MINOR.PATCH`. Push the branch and tag. Verify the remote tag with a fresh
consumer install and check `resolved_commit` in its lock. Keep published tags fixed and issue a
new version for corrections.
[Microsoft's Git release procedure](https://microsoft.github.io/apm/producer/release-a-version/)
