---
description: Classify, place and maintain repository documentation.
applyTo: "**"
document:
  status: APPROVED
  role: PRIMARY_SOURCE
---

# Repository documentation

Classify each passage by **what it describes** before considering its scope.

- **Architecture** describes what would still hold if the solution changed, such as
  business rules, the meaning of data, application responsibilities and technology requirements.
- **Solution design** explains how the chosen solution meets those requirements.
  Separate integration across deployable units from each unit's implementation.

Split mixed documents along these boundaries and link the parts. Keep one source per
topic. Centralize shared references and make each unit's local documentation easy to
find from its root without searching the source tree.

Update the affected sections and index links with code, configuration and workflow
changes. Apply `markdown-metadata`.
