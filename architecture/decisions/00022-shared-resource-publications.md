---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
supersedes: ["00011"]
date: 2026-12-25
tags: ["agentic-resources", "git", "apm", "publication"]
triggers: ["agentic-resources.json", "resource path", "release tag", "apm.lock.yaml", "standalone export"]
---

# 00022 — KIAO publishes catalogued agentic resources from one validated Git commit.

## Context and Problem Statement

[ADR 00011](00011-apm-agentic-resources.md) gave each resource its own repository.
The [release reader](../../operation/agentic-resource-manager/adapters/filesystem/release.go)
could identify one package using a tag such as `v1.0.0`. In a shared repository,
several agents can have that version at the same commit.

The migration keeps the latest package sources and stable agent IDs, records paths
relative to the catalogue and rebuilds locks for a new publication history. What
makes a package available to new conversations, and how can a standalone export
reproduce that selection?

## Decision Drivers

* A [standalone distribution](../constraints.md#c-001--standalone-distribution) must resolve
  its own packages from a single exported commit. A commit cannot contain its own Git ID.
* [Execution provenance](../constraints.md#c-014--execution-provenance) requires the selected
  agent and commit to remain identifiable. Several agents can share a commit. Existing
  conversations and execution records retain their original selection.
* The [published agent](00012-agent-packages-deliver-skills.md) supplies its locked dependencies.
  A change to an unrelated file must leave those dependencies intact.
* Following [P-01](../principles.md#p-01--independence-of-business-rules), the manager
  resolves the selected revision. The runner should be able to request a package by
  agent ID and commit regardless of the publication rule.

The [comparison matrix](00022-shared-resource-publications.cropt.json) distinguishes
the cost of exporting a release from the cost of keeping a draft separate.

## Considered Options

* **A1. Publish the catalogued packages together.** Select one Git commit, resolve each
  catalogue path, read versions from `apm.yml` and verify the agent locks against that tree.
  Deliver the validated set.
* **A2. Publish each package by tag.** Create a qualified tag such as `agent-developer/v1.0.0`
  for each release. Resolve paths at the tagged commits, check shared dependencies and record
  the selected versions in the standalone export.

## Decision Outcome

We chose **A1** because the same commit supplies the versions, sources and locks.
A standalone export can reproduce the delivery without fetching release tags.
The manager identifies a publication by agent ID and commit and locates its source
by catalogue path. See [C-013](../constraints.md#c-013--agentic-resources) and the
[delivery contract](../../docs/solution-design/agentic-resources.md).

## Pros and Cons of the Options

### A1. Publish the catalogued packages together.

* Uncommitted edits stay local. An unrelated change needs no new package version.
* A committed draft can reach new conversations at the next delivery. A stale lock
  blocks the entire delivery.

### A2. Publish each package by tag.

* A committed draft can wait for release. Packages can ship independently even if
  they share a version number.
* The exporter must fetch and verify tags and reconcile conflicting versions of shared
  dependencies before it can assemble a single tree.

## More Information

An offline trial with APM 0.39.1 installed all five base agents from a temporary Git tree
and again from its standalone export. Both runs used `apm install --frozen --trust-transitive-mcp`
with a clean deployment directory beside the source package. The five pairs of deployments
had identical file contents after excluding APM's installation metadata. Changing the
Hybridflow skill without updating the lock caused frozen installation of KIAO Developer
to fail on that dependency.

The initial manifests used relative paths for direct dependencies. For the two consumers
of `agent-developer`, APM recorded absolute `anchored_local_path` values for dependencies
outside the consumer. Moving the tree then broke frozen installation. Declaring those
dependencies directly as well kept the agent link and made the locks portable. The export
copied manifests and locks unchanged. This trial covered APM resolution and installation,
independently of the manager's publication mechanism.
