---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
date: 2026-08-31
tags: ["dashboard", "plugins", "build"]
triggers: ["shared module", "import map", "tree-shaking", "capability", "plugin imports plugin", "@ant-design/icons", "new plugin", "register plugin", "file resolution", "toolbar tab", "first match wins", "scripts/build-assembly.mjs", "catalogue.json", "VITE_PLUGINS", "PluginAssemblyProvider", "@kiao-dashboard-kit/capabilities", "importmap"]
supersedes: []
superseded_by: []
---

# 00008 — Dashboard builds shell and plugins as separate modules.

## Context and Problem Statement

Stores need to load different plugin subsets without source changes. Modules with shared
state must remain single instances across shell and plugin builds.

## Considered Options

* Build the shell and plugins separately and share modules through an import map.
* Add a federation layer.

## Decision Outcome

Chosen option: "Build the shell and plugins separately and share modules through an import map",
because the browser provides module sharing without a federation layer.

See [Dashboard plugin assembly](/exchange/dashboard/docs/solution-design/plugins-assembly.md) for the working rule.
