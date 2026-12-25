---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
status: "accepted"
supersedes: ["00017"]
date: 2026-12-25
tags: ["agentic-resources", "git", "apm", "publication"]
triggers: ["agentic-resources.json", "resource path", "release tag", "apm.lock.yaml", "standalone export"]
---

# 00028 — Publishing agentic resources from a shared Git repository.

## Context and Problem Statement

The requested migration puts multiple APM packages and application code in one Git
repository. Each catalogue entry locates its package by a path relative to the catalogue.
The migration keeps the latest source of each package and the stable agent IDs. It starts
a new publication history and rebuilds all affected agent locks from those sources.

This requires revising [C-013](../contraintes.md#c-013--agentic-resources) and the
repository layout in [ADR 00017](00017-apm-agentic-resources.md). A commit can now contain
several agents at version `1.0.0`. The [release reader](../../../operation/agentic-resource-manager/adapters/filesystem/release.go)
for standalone packages treats a Git tag such as `v1.0.0` as a publication of the repository's sole package.
**What makes a particular package available to new conversations?**

## Decision Drivers

* A [standalone distribution](../contraintes.md#c-001--standalone-distribution) must resolve
  its own packages from a single exported commit. A commit cannot contain its own Git ID.
* [Execution provenance](../contraintes.md#c-014--execution-provenance) requires the selected
  agent and commit to remain identifiable. Several agents can share a commit. Existing
  conversations and execution records retain their original selection.
* The [published agent](00018-agent-packages-deliver-skills.md) supplies its locked dependencies.
  A change to an unrelated file must leave those dependencies intact.
* Following [P-01](../principes.md#p-01--independence-of-business-rules), the manager
  resolves the selected revision. The runner should be able to request a package by
  agent ID and commit regardless of the publication rule.

The [comparison matrix](00028-shared-resource-publications.cropt.json) distinguishes
the cost of exporting a release from the cost of keeping a draft separate.

## Considered Options

* A — Publish the validated contents of the selected repository commit.
* B — Require an explicit Git tag for each package release.

## Decision Outcome

We chose **A — Publish the validated contents of the selected repository commit**.
The same tree supplies the package versions and locked sources, so a single-commit
distribution can reproduce the delivery without fetching release tags. The manager
identifies an agent publication by agent ID and commit. The catalogue locates its
sources by path. See [C-013](../contraintes.md#c-013--agentic-resources) and the
[delivery contract](../../solution-design/agentic-resources.md).

## Pros and Cons of the Options

### A — Publish the validated contents of the selected repository commit.

Delivery selects a commit. The manager reads each package's version from its committed
`apm.yml` and verifies the agent lock against the sources at that revision. The agent ID,
package path and commit identify the snapshot. Worktree changes remain drafts. The same
rule applies to a one-commit export.

* The tree carries everything required to identify and install the current publications.
  A change outside a package and its dependencies needs no new package version.
* An edit committed to a delivered package can reach new conversations at the next delivery.
  Authors must keep unfinished changes out of the delivered snapshot. An outdated lock
  prevents that snapshot from passing verification.

### B — Require an explicit Git tag for each package release.

Each package uses a qualified tag such as `agent-developer/v1.0.0`. The manager reads
the catalogue path and the dependency graph at the tagged commit. The exporter verifies
that the selected versions form a consistent tree, then records the approved versions
in the standalone snapshot so a checkout without source tags can install them.

* A committed draft can wait for an explicit release. Two packages can release independently
  even when they use the same version number.
* The publisher must fetch and check the tags and reproduce the approved selection in
  the destination repository. It must detect any disagreement about a shared dependency
  before assembling a single tree.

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
