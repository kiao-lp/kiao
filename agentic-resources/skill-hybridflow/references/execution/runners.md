---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Runners

Use this guide to assign a card to a worker. See [card settings](../cards.md#settings)
and [run controls](runs.md).

Start, Scheduler, Script, AI and Kiao Ready accept `settings.runner`. Start from any worker
connected to the same Hybridflow store. An unassigned first card uses the receiving worker.
Each assignment changes the active worker for that card and all unassigned successors.

1. Resolve the name with `runner_list`. Save the ID from that registration.
2. Read the entry card with `board_get_card`. Use `board_patch_card` with its revision
   and a patch such as `{"settings":{"runner":"<server-id>"}}` for a Start. Preserve
   every other setting on an AI task. Remove the runner key to inherit the current worker.
3. Call `run_start` with `handle` and the card `id`. Keep the returned run ID on this worker.
   No launch option or script wrapper is needed.
4. Follow `runnerId` and `flowNodeId` in `run_inspect`. Read `output` with `board_get_card`.
   Use `run_script_logs` and `run_control` with the original ID, including after a transfer.

For example, assign Server to Start and leave a Python script unassigned. The script runs
on Server. A successor assigned to Desktop receives the script's output on Desktop.
Each worker resolves its own profiles, permissions, working directories and credentials.
Interactive terminals and conversations stay on their worker.

An enabled Kiao Ready event with `settings.runner` starts only on that worker. Without a
runner ID on the event, it starts on every worker, including workers without an ID.

Read `runner_list` before choosing an id. It returns runner ids, names and `lastSeen` timestamps.
Unknown runner ids are refused when writing task settings. `lastSeen` is read-only and absent
for a runner that has never reported itself alive. A registered name alone does not prove the
machine is currently available or has the required folders, harnesses and profiles.

`runner_get` reads one registration. `runner_create`, `runner_patch` and `runner_delete` manage
registrations; they do not provision machines, send heartbeats or start work. Preserve the full
settings object when changing a task's runner pin, including extension settings. HTTP request
shapes and endpoints are in [api-curl](../api-curl.md).
