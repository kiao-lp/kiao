---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Operational state

← [worker](../../README.md).

[Filesystem state primitives](../../internal/core/filesystem/state.go) and
[application startup](../../internal/app/main.go) own the directory lifecycle.
Each service family owns its persisted documents; see [Components](./components.md#state-and-access).

## Service state

Operational state includes the migration ledger, profiles, registries, conversation histories,
execution logs, the process lock and Dashboard configuration. The worker reads the location from
`KIAO_WORKER_STATE_PATH`.

- Installed `kiao` defaults to `${XDG_STATE_HOME:-$HOME/.local/state}/kiao/stores/<name>-<digest>`.
  It uses the canonical absolute DCMS root to select that directory. [Identify or reattach state](../../../../docs/user-manual/deep-dive/kiao-executable.md#worker-state)
- Docker uses an external state directory when the command supplies `KIAO_WORKER_STATE_PATH`
  on a dedicated mount. The direct worker and Docker runs without that setting default to
  `<dcms-root>/.kiao-config`. [First Docker start with external state](../../../../docs/user-manual/deep-dive/kiao-docker.md#first-start-with-external-state-on-a-vps)

External state and the document tree must be disjoint. Startup resolves existing symlinks even
for a new destination and checks the backing paths of Linux mounts to detect overlapping binds.

When the state directory is under the DCMS root, the worker seeds a `.gitignore` containing `*`
in the state directory to keep transcripts and prompt text out of Source Control and published stores.
The worker keeps any existing file. `Storage` refuses paths into the state directory
(`filesystem.ErrStatePath` → `400`), so no file-API client can read, rename or delete its registries.
Listings, search, link repair and delete-scope walks omit it. Automatic-pass exclusions for the
rest of the store belong to [`.kiao-files`](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/document-store.md#kiao-files).

## Persistence and locking

Registries use temp-file + fsync + rename replacement, so readers see one whole document or the
other. The shared writer does not fsync the directory; a power loss may lose the last write.
The process holds an exclusive `flock` on `state.lock` for its lifetime. Atomic replacement alone
would let two processes discard each other's registry updates; the second instance instead fails
startup with a message naming the path. The kernel releases the lock on process death, so a
refusal indicates a live second instance rather than a lock left by a crash.

## Relocate state at startup

The launcher and Docker entrypoint call `worker prepare-state` before starting services.
Docker prepares the relocated Claude home and managed policy under the same worker lock.
The worker also checks relocation itself before reading its state, including the runner ID.

If the old `.kiao-config` exists, relocation locks both the source and the destination.
An occupied destination or an active lock stops startup and names both paths. The copy includes
hidden files, Unix modes and owners, symbolic links and hard links within the tree.

The copy is staged and synced on the destination volume before the source is renamed under
`.kiao-config.relocating/` on the document volume. An interruption before that rename leaves
the source authoritative. After it, the next start finishes publishing the staged entries and
removes the retired source only after the destination is durable. Publication keeps the
destination's lock held throughout, including when the state directory is the mount point itself.
On success the source and the temporary directories are gone.
The [recovery procedure](../../../../docs/user-manual/deep-dive/kiao-docker.md#recover-an-interrupted-state-move)
applies to both entry points.

The [Docker regression test](../../../../e2e/bin/test-worker-state.sh) exercises recovery and
container replacement on distinct disposable volumes.

## Legacy state adoption

Startup moves `<dcms-root>/.kiao/conversations`
into the state directory and adopts `<dcms-root>/config/quickcms.json` and
`quickcms-view-state.json` as `dashboard.json` and `dashboard-view-state.json`.
Within the state directory it also renames `quickcms.json`, `quickcms-view-state.json` and
`quickcms-view-state-small.json` to their Dashboard equivalents. These operations run under the
state lock, before file-store migrations. Existing destinations win; conflicts and move failures
are logged for the operator and do not fail startup. Cross-filesystem moves fall back to copying
with the source permissions retained.

`claude-trust.json` is retired generated state and is removed with a log entry. The `.kiao`
directory is pruned only when every remaining entry is a known generated leftover; unknown files,
including a `migrations.json` ledger, keep it intact. File-store ledgers follow the separate
[migration baseline and upgrade contract](/migrations/cutover-2026-10-20.md).

The adoption implementation is [state_legacy.go](../../internal/app/state_legacy.go).
The [config-document contract](../../../../agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/config-documents.md) owns allowed names and save effects;
[deployment configuration](./configuration.md) owns environment defaults and validation.

## Harness vocabulary adoption

Before runner initialization, `assembly.AdoptHarnessState` upgrades the runner's owned
conversation metadata, common turn traces and chain logs to the `harness` field. A captured
agent publication retains its `agentId` and version and uses `harness` for its
execution tooling. Transcript text and native session files keep their contents.

The same pass moves `agent-profiles.json` to `harness-profiles.json` and `agent-secrets/` to
`harness-secrets/`. An occupied destination stops startup before either move. Atomic writes
preserve file permissions. `harness-state.json` records successful version 1 adoption, so
subsequent starts do not rescan history. A failed pass can be retried.
