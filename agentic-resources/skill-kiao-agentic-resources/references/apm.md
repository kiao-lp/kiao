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

## Personas, instructions and skills

| What to write | Where to put it | What KIAO supplies at the start of a turn |
| --- | --- | --- |
| **Persona** for one agent | `.apm/agents/*.agent.md` | The selected definition's body sets the agent's role and responsibilities. Dependency personas never merge. |
| **Rule** for one or more consumers | `.apm/instructions/*.instructions.md` in the agent or a shared package | The body of a general rule, or the file pattern and path of a scoped rule. |
| **Skill** for a particular task | `.apm/skills/<name>/SKILL.md` or `SKILL.md` beside `apm.yml` in a standalone package | The name, description and path. Read the skill when the task calls for it. |

To share a rule, declare its package in `dependencies.apm` of each consumer's
`apm.yml` (**direct**), or depend on a package that already declares it
(**transitive**). Both routes work even if the supplying package defines its own
agent. KIAO reads rules from the selected agent and installed module roots under
`apm_modules/`. A copy nested inside another module or a skill example is inert.

### Developer guidance example

The Developer package keeps its skills under `.apm/skills/<name>/SKILL.md`.
Agents that depend on `agent-developer` receive those skills and the
[shared rule](/agentic-resources/agent-developer/.apm/instructions/developer-guidance.instructions.md).
Here is a shortened example.

```markdown
---
description: Choose the skills needed for development work.
applyTo: "**"
---
# Developer guidance

Read applicable skills before acting:

- `code-adjacent-documentation`, when editing repository documentation.
- `software-design`, when designing or changing code.
```

The **shared rule** is in the prompt from the first turn. The skill bodies stay
on disk. For a documentation-only task, open the first skill via its catalogue
path. For a change to both code and documentation, read both. Naming a skill in
prose does not install it.

### Compilation and KIAO turns

[**`apm compile`**](https://microsoft.github.io/apm/reference/cli/compile/) reads
project and installed dependency instructions. Output depends on the targets
and project layout. With APM 0.39.1 targeting Codex and Claude, a Go rule can
appear in the root `AGENTS.md` even in a project without Go files. The generated
`CLAUDE.md` imports `AGENTS.md`.

**KIAO** assembles the package context from the selected snapshot on start and
resume. It reads the original rules independently of compiled files and projected
rules such as `.claude/rules/`. A harness can separately load its working
directory's own instructions.

- **General** — omit `applyTo`, leave it empty or use `"**"` or `"**/*"`.
  KIAO includes identical general bodies once, even across packages.
- **Scoped** — use a glob such as `"**/*.go"`. A YAML list or comma-separated
  string gives alternatives. Any universal alternative makes the rule general.
  For a scoped rule, the model must recognize matching files and read the supplied
  path. The runner cannot predict which files the task will touch.

If a saved draft lacks a rule, start a new draft conversation after adding it.
For ordering, snapshot limits and harness behavior, see [what reaches the model](/docs/solution-design/agentic-resources.md#what-reaches-the-model).

## Source, manifest and install output

| Source or output | Purpose |
| --- | --- |
| `apm.yml` | Declares the package name and version, dependency sources, their requested refs and optional harness targets. |
| `.apm/` | Holds authored primitives. Keep support files beside the skill and link to them relatively. |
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
