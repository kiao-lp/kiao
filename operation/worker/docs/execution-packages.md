---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Installed execution packages

[Delivery and harness binding](/docs/solution-design/agentic-resources.md#package-delivery-and-harness-binding)

## Installed package immutability

**An installed package is read-only.** The worker writes the files in a staging directory,
checks them against the source digest, then installs the tree with read-only files and directories.
SHA-256 covers the relative path and bytes of every file in the tree, including hidden files and
files named like logs. The worker rejects symlinks and special files. It keeps the expected digest
in a sibling manifest and rebuilds runtime bindings from the verified files.

| Write path | Destination and protection |
| --- | --- |
| Git checkout, APM install and compile, dependency download and package export | The manager writes in editable source repositories, isolated preparation directories and its own caches. The worker installs the returned file map. |
| Worker install, draft snapshots and cache metadata | The worker stages a complete package beside the installed tree. The manifest and the saved draft source sit beside the installed tree. |
| MCP diagnostics, stdio relay and tool calls | Probes and subprocesses start in the DCMS root or the turn's working directory. The worker sets `KIAO_MCP_LOG_DIR` for every stdio binding from a package, including commands wrapping another MCP process. This overrides the KIAO MCP module's installation-relative log default. Draft diagnostics use a disposable directory with separate package and log paths. |

Turn preparation checks `initialize` and `tools/list` under a shared **12-second** deadline.
The explicit agent diagnostic also checks Hybridflow store access when the server's transport
is ready. A refused store read has diagnostic stage `store`. For required Hybridflow on an
AI card, see the [playback check](playing-board.md#required-hybridflow).
| Harnesses, skills and subprocesses | The runner rejects working directories in the cache, including symlink aliases. Harness configuration, session files, traces and generated files belong in the harness state, working directory or a temporary directory. This includes caches that scripts might otherwise create beside imports and assets. |
| DCMS and its MCP file tools | The configured state directory is protected from saves, uploads, extraction, copies, media output, subsidiary and index operations, renames and deletions. The check follows existing symlink prefixes and protects ancestors from recursive deletion or moves. Link repair and other store walks skip state. |
| Startup migrations and legacy skill retirement | The migration helper excludes the configured state and its physical location even with an empty `.kiao-files`. Legacy skill retirement inspects its named workspace and harness directories. Published skills are read through their installed paths. |
| Source Control and host maintenance | Git ignores cache files by default and the worker rejects direct Git operations on state paths. Shell commands, forced Git changes, backups and sync tools running with the owner's access can change a live cache. The worker checks the full digest before reuse and again before spawning the harness. |

When the digest differs, the worker fetches the exact publication from the resource manager or
loads the saved draft source. It verifies the selected commit or draft ID and APM lock digest. It
compares the source file digest with the recorded digest when available, validates the staged and
installed trees, and then allows launch. The displaced tree stays in a sibling quarantine directory,
which also preserves any installation-relative logs from older workers.

A healthy legacy draft supplies its own recovery source once its full digest and lock have been
verified. An already damaged legacy draft with no verified snapshot requires a new draft
conversation. An unavailable or inconsistent recovery source prevents launch.

## Legacy skill retirement

At startup the worker retires legacy copies from `.agent/skills`, `.agents/skills` and `.claude/skills`
at the DCMS root and in the worker's home. It checks the Codex skills in the worker's home
and the configuration paths from `CLAUDE_CONFIG_DIR` and `CODEX_HOME`. The
image includes the shell home on the development volume.

The worker identifies copies by their KIAO installation marker or by an exact content match with
a former Git-tracked skill. The latter check requires a single regular `SKILL.md` and accepts
either Git checkout line ending.
