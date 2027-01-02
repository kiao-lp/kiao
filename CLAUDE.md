---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# CLAUDE.md

Guidance for the Claude Code harness (claude.ai/code). Start with the shared repository guidance.
[AGENTS.md](AGENTS.md)

## The verdict hooks

Dashboard starts a fresh Claude Code process for each message. A detached
[end-to-end run](AGENTS.md#e2e-tests-playwright) may finish between messages,
so the [hooks](.claude/settings.json) deliver its verdict once to an active turn.
Report the result and any failures. If the run is still active, wait for it or
check its status before starting another.

Keep the [Stop hook](e2e/bin/run-tests.sh) limited to an unread result. It must
never block a continuation it requested or hold a turn open for an unfinished run.

## A turn's scope

A turn's folder sets its working directory. Validate that it stays inside the
DCMS root even after resolving symlinks. Claude Code receives the whole store
through `--add-dir`, and its tools run with the service account's access.
See [the permission policy](agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/turn-control.md#withdrawing-bypass)
for deployment defaults and the effect of withdrawing bypass.

## Skill sources

Edit `agentic-resources/skill-<name>/SKILL.md` in this checkout and [refresh the locks](bin/README.md#develop-a-catalogued-agent). The agent's APM
publication determines the skills available to its turns.
