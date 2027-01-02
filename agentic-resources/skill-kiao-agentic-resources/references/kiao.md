---
document:
  status: APPROVED
  role: PRIMARY_SOURCE
---

# KIAO resource lifecycle

## Edit a catalogued package

1. Find the entry in `agentic-resources.json`. Its **path** is relative to that file.
   Edit the directory in the enclosing Git checkout. The catalogue name is the resource
   key. Keep the agent ID stable in both the catalogue and `agent.json`.
2. Keep a skill's `SKILL.md` and companion files together. For an MCP server, include
   the current runtime and its APM declaration. Keep the agent's **persona** in
   `.apm/agents/*.agent.md`. Share rules through `.apm/instructions/*.instructions.md`
   and put task-specific procedures in skills. See [personas, instructions and skills](apm.md#personas-instructions-and-skills).
   Set the package version in `apm.yml`.
3. Declare dependencies with **relative paths** from the consuming manifest. For example,
   use `path: ../skill-hybridflow`. A path may target a skill inside another agent.
   For locking and replay, the catalogue script gives transitive packages outside
   the agent direct relative paths in a temporary manifest. Check the generated
   lock for portable paths.
4. Stage the source changes and catalogue in Git. From the base project run
   `python3 bin/agentic-resources.py lock .`. For a larger assembly, pass each
   project directory in the same repository. The command reads the **Git index**
   and writes the refreshed agent locks into the working tree. Review and stage them.
5. Commit the sources and locks together. Run
   `python3 bin/agentic-resources.py stage /tmp/kiao-snapshot .` with a fresh
   destination and the same project arguments. This builds from **HEAD** and checks
   frozen installation before making the snapshot available. Deliver it with the
   application. [Delivery and storage](/docs/solution-design/agentic-resources.md)

## Use an instance

Dashboard shows the selected commit and package path for delivered resources.
Edit these in the project checkout. The manager can also host separate editable
projects. For those projects use **Install draft dependencies**, **Use local draft**
and the publication controls in Dashboard.
[Manager configuration and API](/operation/agentic-resource-manager/docs/README.md)

## Source-to-execution audit

1. Identify the agent ID and commit in the conversation and `task_execution`.
2. Compare the source manifest and lock at that revision with the selected package's
   lock digest. The snapshot's `catalogue.json` identifies the repository-relative path.
3. Inspect the installed deployment in the worker cache.
   [Storage inventory](/docs/solution-design/agentic-resources.md#storage-inventory)
