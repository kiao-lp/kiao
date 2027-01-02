---
name: kiao-verify
description: Verify KIAO changes with scoped tests, changed-code coverage or the throwaway Dashboard, worker and agentic-resource-manager stack.
---

# Verify KIAO changes

Run the smallest relevant Go package, Vitest file or Playwright spec. Use the full suite when the scope or a targeted failure warrants it. For documentation, review the diff, links and rendering. Run Playwright through `e2e/bin/run-tests.sh`; it creates the per-worker stacks, bounds execution and reports failures.

For agent resources, install the exact draft or publication in a clean checkout with the catalogue's APM version. Check required rules from the packaged skill, with each affected container as the working directory.

## Check changed behaviour

For new branches, error handling or uncertain test reach, inspect the **changed production code** from the base checkout with `npm run coverage -- --diff --uncovered`. Use `--base REV` for committed work, `--component worker.runner` or `--file PATH` to narrow the scope. Each command runs the owning suites without starting KIAO. Add `--read` to query a matching full measurement without rerunning tests, and use `npm run --silent coverage -- --read --diff --json` for structured output.

Inspect missing and skipped results before interpreting the percentages. Go reports whole blocks. Check that assertions exercise the expected behaviour and add useful cases, then rerun the relevant tests. Use `npm run metrics` for a complete Architecture evaluation. See [coverage instructions](/bin/architecture/README.md#test-coverage) in the base checkout for scope and report paths.

## Launch the throwaway stack

From the KIAO base tree, start Dashboard, worker and agentic-resource-manager
with temporary data. This stack needs no configuration or Docker.

```bash
cd e2e && bash bin/start-env.sh   # run in background; ~60s to ready
```

Services: worker (:48310, auth debug), agentic-resource-manager (:48360, auth debug)
and Dashboard (:48332, no security). Boards require a separate hybridflow-store.
Agent repositories use the temporary store. The launcher uses Git and selects the
APM version from `agentic-resources.json`. The resource-manager port defaults to the
worker port plus 50. Inspect the temporary DCMS root printed by the launcher to verify
writes. Stop the launcher to tear down the stack and remove its temporary data.

Ready check: `curl -s --noproxy '*' http://localhost:48332/dashboard/`.

## Boards need a service the harness does not start

A board is a row in PostgreSQL behind **hybridflow-store**, and `start-env.sh`
starts no such service. So the boards page of that stack answers nothing: the
dev proxy sends `/api/hybridflow` to `KIAO_WORKER_HYBRIDFLOW_URL`, which
defaults to `http://localhost:18081` with nothing listening on it.

To check anything about a board at runtime, give the stack a backend before
launching it:

```bash
KIAO_WORKER_HYBRIDFLOW_URL=… KIAO_WORKER_HYBRIDFLOW_TOKEN=… \
  bash bin/start-env.sh
```

Run one of your own for that — [the store test guide](/operation/hybridflow-store/docs/README.md#tests) has the
two commands, a throwaway postgres container and `go run .`. **Do not point it
at the production service**: the boards there are the real ones, one list for
every environment, and a verification run would be writing to them.

## Gotchas

- **Corporate proxy**: when `http_proxy` is set, always use
  `curl --noproxy '*'` for localhost or you get a bogus 403.
- Go toolchain: `bin/find-go.sh` selects Go. See the KIAO base `AGENTS.md` for
  the required version.
- Expected console noise in the browser: 404 for `/config/dashboard.json` on a
  first run (the config document is seeded on that 404).

## Driving Dashboard (Playwright MCP)

- Open a file directly: `http://localhost:48332/dashboard/<path>` (e.g.
  `welcome.md`, `works/beta/article.md`).
- Markdown editor source pane is `.cm-content` (CodeMirror 6).
- Unit editor: bottom-toolbar buttons switch views (setting=config,
  file-text=article, edit=exercises); the article view needs the Article
  switch enabled in the config view's Translations table first.
- Synthetic image paste (clipboard APIs unavailable headless): build a
  `File` from a canvas blob, put it in a `DataTransfer`, dispatch
  `new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })`
  on `.cm-content`.
- Worker API for asserting writes: `GET :48310/list?path=` /
  `getFile?path=` (debug auth mode accepts unauthenticated requests).
